/**
 * Pure: the two MVP rules (HANDOFF.md §7). Each takes the trace, the steps and the parsed files and
 * returns candidate findings with their cost; thresholds and ranking happen in index.ts.
 *
 * Known limitations:
 * - Function props: the recorder calls two functions "the same value" when their source text is
 *   identical, but two closures with the same text can capture different values. So rule 1 only
 *   trusts that for a function prop when the source shows the function is created in a render (an
 *   inline arrow or function, or a local one that isn't wrapped in useCallback), possibly passed
 *   down through props; otherwise the finding is skipped. A closure that captures a changed value
 *   but whose child never calls it during render is still reported, which is right: the child
 *   re-rendered for nothing.
 * - Rule 2 only sees a setter called directly in the effect's own body. Not detected: an effect
 *   whose callback is a local function (`useEffect(sync, [v])`), and a setter called inside another
 *   callback that runs synchronously (`xs.forEach((x) => setN(x))`).
 * - Rule 2's cost is the time of the component's own re-render in the extra update (its subtree),
 *   so two components setting state in the same update each carry only their part.
 */
import type { Finding, FixKind, InteractionStep, RecordedCommit, RecordedTrace, RenderedComponent, SourceLocation } from '../shared/types.js';
import { median } from '../recorder/summarize.js';
import {
  canHoist,
  confirmStateInEffect,
  dependenciesOf,
  findJsxProp,
  inComponentBody,
  isFunctionValue,
  lineOf,
  setterCallsIn,
  snippetOf,
  textOf,
  type JsxPropMatch,
  type ParsedFile,
  type PropValueKind,
  type StateInEffectSource,
} from './source.js';
import { round } from './steps.js';
import { msText, type UnitWords } from './words.js';

/** Timings as medians over the runs. */
export interface Timing {
  commitMs(commit: number): number;
  componentMs(commit: number, rendered: number): number;
  /**
   * A component's part of its commit's time: the commit's median time × the median share of the
   * commit that component (with everything below it) took. Both come from the same per-run
   * numbers, so it never exceeds the commit and the rest of the commit stays visible.
   */
  componentShareMs(commit: number, rendered: number): number;
}

export interface RuleContext {
  trace: RecordedTrace;
  steps: InteractionStep[];
  files: ParsedFile[];
  timing: Timing;
  unit: UnitWords;
}

export type Candidate = Omit<Finding, 'rank'>;

/** How far rule 1 follows a prop up through components that only pass it along. */
const MAX_PROP_HOPS = 3;

function stepOfCommit(steps: readonly InteractionStep[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const step of steps) for (const c of step.commits) map.set(c, step.index);
  return map;
}

/** True when `rendered[index]` is below `rendered[ancestor]` in the commit. */
function isBelow(commit: RecordedCommit, index: number, ancestor: number): boolean {
  for (let p = commit.rendered[index]?.parentIndex ?? null; p !== null; p = commit.rendered[p]?.parentIndex ?? null) {
    if (p === ancestor) return true;
  }
  return false;
}

/** Components that rendered below `rendered[index]` in the commit (render order is depth-first, so the subtree is contiguous). */
export function descendantsOf(commit: RecordedCommit, index: number): RenderedComponent[] {
  if (!commit.rendered[index]) return [];
  const inside = new Set([index]);
  const below: RenderedComponent[] = [];
  for (let j = index + 1; j < commit.rendered.length; j += 1) {
    const r = commit.rendered[j]!;
    if (r.parentIndex === null || !inside.has(r.parentIndex)) break;
    inside.add(j);
    below.push(r);
  }
  return below;
}

/** Rule 1's runtime check: a memo component re-rendered and every changed prop kept its value. */
export function isMemoBreak(r: RenderedComponent): boolean {
  return (
    r.memo &&
    r.phase === 'update' &&
    r.changedProps.length > 0 &&
    r.changedState.length === 0 &&
    r.changedContext.length === 0 &&
    r.changedProps.every((p) => p.sameValue)
  );
}

interface Hit {
  commit: number;
  step: number;
  ms: number;
  renders: number;
  below: Record<string, number>;
}

/** Per-step sums for the steps a finding happened on. */
function perAffectedStep(hits: readonly Hit[], value: (hit: Hit) => number): number[] {
  const sums = new Map<number, number>();
  for (const h of hits) sums.set(h.step, (sums.get(h.step) ?? 0) + value(h));
  return [...sums.values()];
}

/** Mean over all steps (total / steps) and median over the affected steps. */
function costs(hits: readonly Hit[], steps: number, value: (hit: Hit) => number): { mean: number; affected: number } {
  const sums = perAffectedStep(hits, value);
  const total = sums.reduce((a, b) => a + b, 0);
  return { mean: steps ? round(total / steps) : 0, affected: median(sums) };
}

function newThing(type: string): string {
  if (type === 'function') return 'function';
  if (type === 'array') return 'array';
  return 'object';
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function times(n: number): string {
  if (Math.abs(n - 1) < 0.05) return 'one';
  return String(round(n));
}

/** "about 20 ms per letter" when it happened on every step, "on 2 of 5 letters, about 40 ms each" otherwise. */
function costText(ms: number, affected: number, steps: number, unit: UnitWords): string {
  return affected === steps ? `about ${msText(ms)} per ${unit.one}` : `on ${affected} of ${count(steps, unit.one, unit.many)}, about ${msText(ms)} each`;
}

// ---------------------------------------------------------------------------
// Rule 1: an unstable prop breaks memo
// ---------------------------------------------------------------------------

interface PropSource {
  location: SourceLocation | null;
  /** Other places that pass the prop to the same component. */
  others: SourceLocation[];
  fixKind: FixKind;
  fixCode: string | null;
  /** The local variable that holds the value where it's created, if any. */
  variable: string | null;
  /** Components the value is passed through on its way down (innermost first). */
  via: string[];
  /** Set when the value comes from props further up than the files show: that component's name. */
  passedInto: string | null;
  /** The variable the suggested fix introduces, when the value was inline. */
  newVariable: string | null;
  /** An object or array that uses nothing from the component: the module constant to move it to. */
  hoist: { name: string; code: string } | null;
  /** A function declared with `function name() {}` in the component, passed by name: where it's declared. */
  declaredAt: SourceLocation | null;
  /** For declaredAt: why its dependency list is what it is, from what the function reads. */
  depsNote: string;
}

/** Why a declared function's useCallback list is what it is, worded from what it actually reads. */
function dependencyNote(deps: readonly string[], setters: readonly { setter: string; updaterOnly: boolean }[]): string {
  const code = (names: readonly string[]): string => names.map((d) => `\`${d}\``).join(', ');
  if (deps.length) return `The dependency list holds what it reads from the component: ${code(deps)}.`;
  if (setters.length === 0) return 'The dependency list can stay empty: it reads nothing from the component.';
  const names = setters.map((s) => s.setter);
  return setters.every((s) => s.updaterOnly)
    ? `The dependency list can stay empty: it only calls ${code(names)}, with an updater (\`${names[0]}((prev) => …)\`), so it never reads the current state, and a state setter never changes.`
    : `The dependency list can stay empty: the only thing it uses from the component is ${code(names)}, and a state setter never changes.`;
}

/** `columns` → `COLUMNS`, `sortOrder` → `SORT_ORDER`. */
function constantName(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/** Inline values first: they're the ones made anew on every render. Memoized ones last. */
const KIND_ORDER: Record<PropValueKind, number> = {
  'inline-object': 0,
  'inline-array': 0,
  'inline-function': 0,
  'local-object': 1,
  'local-array': 1,
  'local-function': 1,
  'local-value': 1,
  prop: 2,
  other: 3,
  memoized: 4,
};

function pick(matches: JsxPropMatch[], rendered: ReadonlySet<string>): { best: JsxPropMatch | null; rest: JsxPropMatch[] } {
  const inRendered = matches.filter((m) => m.enclosing.some((name) => rendered.has(name)));
  const pool = (inRendered.length ? inRendered : matches).slice().sort((a, b) => KIND_ORDER[a.valueKind] - KIND_ORDER[b.valueKind]);
  const best = pool[0] ?? null;
  return { best, rest: matches.filter((m) => m !== best) };
}

function attributeLocation(m: JsxPropMatch): SourceLocation {
  return { file: m.file.path, line: m.line, snippet: m.snippet };
}

/** Where the prop's value is created, and whether the source confirms it's made anew on every render. */
function propSource(ctx: RuleContext, component: string, prop: string, type: string, commit: RecordedCommit): PropSource | null {
  const rendered = new Set(commit.rendered.map((r) => r.name));
  const isFunction = type === 'function';
  const hook: FixKind = isFunction ? 'useCallback' : 'useMemo';
  const { best, rest } = pick(findJsxProp(ctx.files, component, prop), rendered);
  const others = rest.map(attributeLocation);
  const none = { hoist: null, declaredAt: null, depsNote: '' };
  if (!best) return isFunction ? null : { location: null, others, fixKind: hook, fixCode: null, variable: null, via: [], passedInto: null, newVariable: null, ...none };

  // Follow a value that only passes through props up to where it's created.
  let origin = best;
  const via: string[] = [];
  for (let hop = 0; hop < MAX_PROP_HOPS && origin.valueKind === 'prop' && origin.fromProp; hop += 1) {
    via.push(origin.fromProp.component);
    const up = pick(findJsxProp(ctx.files, origin.fromProp.component, origin.fromProp.prop), rendered).best;
    if (!up) break;
    origin = up;
  }
  const resolved = origin.valueKind !== 'prop';
  // Functions are compared by source text, which can't see captured values: only trust it when the
  // source shows a function created in a render (inline, or a local function).
  if (isFunction && !(resolved && (origin.valueKind === 'inline-function' || origin.valueKind === 'local-function'))) return null;
  if (!resolved) {
    const into = via.at(-1) ?? origin.enclosing[0] ?? component;
    return { location: attributeLocation(best), others, fixKind: hook, fixCode: null, variable: null, via, passedInto: into, newVariable: null, ...none };
  }

  const local = origin.variable !== null && origin.valueExpression !== null && origin.valueKind.startsWith('local-');
  const where = local ? origin.valueExpression! : origin.attribute;
  const location: SourceLocation = {
    file: origin.file.path,
    line: lineOf(origin.file, where),
    snippet: local ? `${origin.variable} = ${snippetOf(origin.file, where, 80)}` : origin.snippet,
  };
  const base = { location, others, variable: origin.variable, via, passedInto: null, newVariable: null, ...none };
  if (origin.valueKind === 'memoized') return { ...base, fixKind: 'stabilize-deps', fixCode: null };

  let fixCode: string | null = null;
  let newVariable: string | null = null;
  let hoist: PropSource['hoist'] = null;
  let declaredAt: SourceLocation | null = null;
  let depsNote = '';
  const expr = origin.valueExpression;
  const name = origin.variable ?? origin.attribute.name.getText(origin.file.source);
  if (expr && origin.valueKind !== 'local-function' && origin.valueKind !== 'other') {
    const body = textOf(origin.file, expr);
    // A literal that reads nothing from any function around it can live outside: simpler than useMemo.
    if (!isFunction && body.length <= 100 && canHoist(expr)) hoist = { name: constantName(name), code: `const ${constantName(name)} = ${body};` };
    // Hook code only where a hook can be called: in the component's (or custom hook's) own body,
    // not inside a `.map` callback or a render helper.
    if (body.length <= 100 && inComponentBody(expr)) {
      const deps = dependenciesOf(expr);
      if (!origin.variable) newVariable = name;
      fixCode = isFunction
        ? `const ${name} = useCallback(${body}, [${deps.join(', ')}]);`
        : `const ${name} = useMemo(() => ${body.startsWith('{') ? `(${body})` : body}, [${deps.join(', ')}]);`;
    }
  }
  const decl = origin.declaration;
  if (decl && origin.valueKind === 'local-function') {
    const params = decl.parameters.map((p) => textOf(origin.file, p)).join(', ');
    declaredAt = { file: origin.file.path, line: lineOf(origin.file, decl), snippet: `function ${name}(${params}) { … }` };
    const deps = dependenciesOf(decl);
    fixCode = `const ${name} = useCallback((${params}) => { … }, [${deps.join(', ')}]);`;
    depsNote = dependencyNote(deps, setterCallsIn(decl));
  }
  return { ...base, fixKind: hook, fixCode, newVariable, hoist, declaredAt, depsNote };
}

/** What one wasted update looks like for a rule 1 finding (medians over the updates it happened in). */
export interface WasteShape {
  /** Instances of the memo component that re-rendered for nothing in one update (100 list rows: 100). */
  instances: number;
  /** Components below them that re-rendered with them in one update: `{ ResultRow: 200 }`. */
  below: Record<string, number>;
  /** Updates per affected step it happened in (2 when a follow-up update re-renders it again). */
  updatesPerStep: number;
}

/** The top-level memo-break renders of `component` in a commit (a nested instance is inside its ancestor's time). */
function wastedInstances(commit: RecordedCommit, component: string): number[] {
  const found: number[] = [];
  commit.rendered.forEach((r, ri) => {
    if (r.name === component && isMemoBreak(r) && !found.some((a) => isBelow(commit, ri, a))) found.push(ri);
  });
  return found;
}

export function wasteShape(trace: RecordedTrace, steps: readonly InteractionStep[], component: string, commits: readonly number[]): WasteShape {
  const stepIndex = stepOfCommit(steps);
  const unique = [...new Set(commits)];
  const perCommit = unique.map((ci) => {
    const commit = trace.commits[ci];
    const below: Record<string, number> = {};
    const roots = commit ? wastedInstances(commit, component) : [];
    for (const ri of roots) for (const d of descendantsOf(commit!, ri)) below[d.name] = (below[d.name] ?? 0) + 1;
    return { instances: roots.length, below };
  });
  const names = [...new Set(perCommit.flatMap((c) => Object.keys(c.below)))];
  const updates = new Map<number, number>();
  for (const ci of unique) {
    const s = stepIndex.get(ci);
    if (s !== undefined) updates.set(s, (updates.get(s) ?? 0) + 1);
  }
  return {
    instances: median(perCommit.map((c) => c.instances)),
    below: Object.fromEntries(names.map((name) => [name, median(perCommit.map((c) => c.below[name] ?? 0))])),
    updatesPerStep: median([...updates.values()]),
  };
}

/** "twice", "3 times"; empty for once. */
export function repeatText(updates: number): string {
  const n = Math.round(updates);
  if (n <= 1) return '';
  return n === 2 ? 'twice' : `${n} times`;
}

export function unstablePropCandidates(ctx: RuleContext): Candidate[] {
  const stepIndex = stepOfCommit(ctx.steps);
  const groups = new Map<string, { props: { name: string; type: string }[]; hits: Hit[]; firstCommit: RecordedCommit }>();

  for (const step of ctx.steps) {
    for (const ci of step.commits) {
      const commit = ctx.trace.commits[ci];
      if (!commit) continue;
      const hitIndexes = new Map<string, number[]>(); // per component, in this commit
      commit.rendered.forEach((r, ri) => {
        if (!isMemoBreak(r)) return;
        // A nested instance (a memo tree rendering itself) is already inside its ancestor's time.
        const seen = hitIndexes.get(r.name) ?? [];
        if (seen.some((a) => isBelow(commit, ri, a))) return;
        hitIndexes.set(r.name, [...seen, ri]);
        const below: Record<string, number> = {};
        const descendants = descendantsOf(commit, ri);
        for (const d of descendants) below[d.name] = (below[d.name] ?? 0) + 1;
        const group = groups.get(r.name) ?? { props: [], hits: [], firstCommit: commit };
        for (const p of r.changedProps) if (!group.props.some((g) => g.name === p.name)) group.props.push({ name: p.name, type: p.type });
        group.hits.push({ commit: ci, step: stepIndex.get(ci) ?? step.index, ms: ctx.timing.componentShareMs(ci, ri), renders: 1 + descendants.length, below });
        groups.set(r.name, group);
      });
    }
  }

  const candidates: Candidate[] = [];
  const n = ctx.steps.length;
  for (const [component, group] of groups) {
    const sources = group.props.map((p) => ({ prop: p, source: propSource(ctx, component, p.name, p.type, group.firstCommit) }));
    // Every changed prop must be confirmed, or the render may have been needed (a closure with new values).
    if (sources.some((s) => s.source === null)) continue;
    const confirmed = sources as { prop: { name: string; type: string }; source: PropSource }[];
    const primary = confirmed.find((s) => s.source.location && !s.source.passedInto) ?? confirmed.find((s) => s.source.location) ?? confirmed[0];
    if (!primary) continue;
    const { prop, source } = primary;
    const otherProps = confirmed.filter((s) => s !== primary).map((s) => s.prop.name);

    const ms = costs(group.hits, n, (h) => h.ms);
    const renders = costs(group.hits, n, (h) => h.renders);
    const names = [...new Set(group.hits.flatMap((h) => Object.keys(h.below)))];
    const below = Object.fromEntries(names.map((name) => [name, median(perAffectedStep(group.hits, (h) => h.below[name] ?? 0))]));
    const stepsAffected = new Set(group.hits.map((h) => h.step)).size;
    const everyStep = stepsAffected === n;
    const commits = [...new Set(group.hits.map((h) => h.commit))];
    // The texts describe one update (as the card's tree does) and say how often it repeats per step.
    const shape = wasteShape(ctx.trace, ctx.steps, component, commits);
    const instances = Math.round(shape.instances);

    const thing = newThing(prop.type);
    const where = source.location ? `${source.location.file}:${source.location.line}` : null;
    const belowText = Object.entries(shape.below)
      .filter(([, k]) => k > 0)
      .map(([name, k]) => `${round(k)} ${name}`)
      .join(', ');
    const repeat = repeatText(shape.updatesPerStep);
    const how = `${repeat ? `${repeat} ` : ''}${everyStep ? `on every ${ctx.unit.one}` : `on some ${ctx.unit.many}`}`;
    const subject = instances > 1 ? `${instances} × ${component} (memo) re-render` : `${component} (memo) re-renders`;
    const otherText = otherProps.length ? ` (also ${otherProps.map((o) => `\`${o}\``).join(', ')})` : '';
    const viaText = source.via.length && !source.passedInto ? ` and passed down through ${source.via.join(', ')}` : '';
    const alsoText = source.others.length ? ` It is also passed at ${source.others.map((o) => `${o.file}:${o.line}`).join(', ')}.` : '';
    const hookName = source.fixKind === 'useCallback' ? 'useCallback' : 'useMemo';

    let createdText: string;
    let fixShort: string;
    let fixLong: string;
    if (source.passedInto) {
      createdText = where ? `, passed in from ${source.passedInto}'s parent (${where})` : '';
      fixShort = `make it stable where it is created, above ${source.passedInto} (${hookName})`;
      fixLong = `\`${prop.name}\` is passed in from ${source.passedInto}'s parent, and the files don't show where it is created. Make it stable where it is created, with ${hookName}, so ${component} gets the same ${thing} until its contents change.`;
    } else if (source.fixKind === 'stabilize-deps') {
      createdText = where ? `, created at ${where}${viaText}` : '';
      fixShort = `it's already memoized, but a dependency changes on every render; make that dependency stable too`;
      fixLong = `\`${prop.name}\` is already wrapped in useMemo or useCallback, but one of its dependencies changes on every render. Make that dependency stable too, so ${component} gets the same ${thing} until its contents change.`;
    } else if (source.hoist) {
      createdText = where ? `, created at ${where}${viaText}` : '';
      fixShort = `move it out of the component, since it uses nothing from it, or wrap it in ${hookName}`;
      fixLong =
        `It uses nothing from the component, so move it outside, to the top of the file: \`${source.hoist.code}\`, then pass \`${prop.name}={${source.hoist.name}}\`. ` +
        `${component} then gets the same ${thing} on every render.${source.fixCode ? ` Wrapping it in ${hookName} also works: \`${source.fixCode}\`.` : ''}`;
    } else {
      const declared = source.declaredAt ? ` (declared at ${source.declaredAt.file}:${source.declaredAt.line})` : '';
      createdText = !where
        ? ''
        : source.declaredAt
          ? `, passed at ${where}${viaText}; \`${source.variable}\` is declared at ${source.declaredAt.file}:${source.declaredAt.line}`
          : `, created at ${where}${viaText}`;
      fixShort = source.declaredAt ? `wrap \`${source.variable}\` in ${hookName}` : `wrap it in ${hookName}`;
      const passHint = source.fixCode && source.newVariable ? `, then pass \`${source.newVariable}={${source.newVariable}}\`` : '';
      fixLong = source.declaredAt
        ? `Wrap \`${source.variable}\`${declared} in ${hookName} so ${component} gets the same ${thing} until its dependencies change: \`${source.fixCode}\`, keeping its body. ${source.depsNote}`
        : `Wrap it in ${hookName} so ${component} gets the same ${thing} until its contents change${source.fixCode ? `: \`${source.fixCode}\`${passHint}` : ''}.`;
    }

    candidates.push({
      id: `unstable-prop:${component}:${prop.name}`,
      rule: 'unstable-prop',
      component,
      prop,
      location: source.location,
      ...(source.others.length ? { otherLocations: source.others } : {}),
      stepsAffected,
      steps: n,
      commits,
      msPerStep: ms.mean,
      msPerAffectedStep: ms.affected,
      rendersPerStep: renders.mean,
      rendersPerAffectedStep: renders.affected,
      below,
      fix: { kind: source.fixKind, compilerFixes: true },
      texts: {
        summary:
          `${subject}${belowText ? ` with ${belowText} below ${instances > 1 ? 'them' : 'it'}` : ''} ${how}: prop \`${prop.name}\`${otherText} is a new ${thing} each render with the same value` +
          `${createdText}. Wasted: ${costText(ms.affected, stepsAffected, n, ctx.unit)}. Fix: ${fixShort} (React Compiler would do this automatically).${alsoText}`,
        why:
          `memo only skips a render when every prop is the same object as last time. \`${prop.name}\` looks the same, but it's a new ${thing} on every render, ` +
          `so ${component}${belowText ? ` and everything below it` : ''} re-renders for nothing.`,
        line: where
          ? `\`${source.location!.snippet}\` at ${where}${source.passedInto ? ` (it comes from ${source.passedInto}'s props)` : ''}.` +
            `${source.declaredAt ? ` \`${source.variable}\` is declared at ${source.declaredAt.file}:${source.declaredAt.line}: \`${source.declaredAt.snippet}\`.` : ''}${alsoText}`
          : `The line that passes \`${prop.name}\` to ${component} wasn't found in the files.`,
        fix: `${fixLong} React Compiler would do this automatically.`,
      },
    });
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Rule 2: state set inside an effect
// ---------------------------------------------------------------------------

export function stateInEffectCandidates(ctx: RuleContext): Candidate[] {
  const stepIndex = stepOfCommit(ctx.steps);
  interface Occurrence {
    component: string;
    hook: number;
    /** Per commit: the component's own re-render (its subtree), time and renders. */
    perCommit: Map<number, { ms: number; renders: number }>;
  }
  const occurrences = new Map<string, Occurrence>();
  const { commits } = ctx.trace;
  for (let ci = 1; ci < commits.length; ci += 1) {
    const commit = commits[ci]!;
    const prev = commits[ci - 1]!;
    if (commit.inputSeq !== prev.inputSeq) continue; // input in between: not a follow-up
    const before = new Set(prev.rendered.map((r) => r.name));
    commit.rendered.forEach((r, ri) => {
      if (r.phase !== 'update' || !before.has(r.name)) return;
      for (const s of r.changedState) {
        const key = `${r.name}#${s.hook}`;
        const entry = occurrences.get(key) ?? { component: r.name, hook: s.hook, perCommit: new Map() };
        const cost = entry.perCommit.get(ci) ?? { ms: 0, renders: 0 };
        cost.ms += ctx.timing.componentShareMs(ci, ri);
        cost.renders += 1 + descendantsOf(commit, ri).length;
        entry.perCommit.set(ci, cost);
        occurrences.set(key, entry);
      }
    });
  }

  // Setters called in the same effect (EditContact's setName and setEmail) are one problem with one
  // fix: one finding, led by the first hook, costed once per update (the same re-render).
  interface Member {
    hook: number;
    source: StateInEffectSource;
    perCommit: Occurrence['perCommit'];
  }
  const sameEffect = new Map<string, { component: string; members: Member[] }>();
  for (const { component, hook, perCommit } of occurrences.values()) {
    const source = confirmStateInEffect(ctx.files, component, hook);
    if (!source) continue;
    const key = `${component}\0${source.file.path}\0${source.effectCall.pos}`;
    const group = sameEffect.get(key) ?? { component, members: [] };
    group.members.push({ hook, source, perCommit });
    sameEffect.set(key, group);
  }

  const byId = new Map<string, Candidate>();
  const n = ctx.steps.length;
  for (const { component, members } of sameEffect.values()) {
    members.sort((a, b) => a.hook - b.hook);
    const { hook, source } = members[0]!;
    const perCommit = new Map<number, { ms: number; renders: number }>();
    for (const m of members) {
      for (const [c, cost] of m.perCommit) {
        const seen = perCommit.get(c);
        perCommit.set(c, { ms: Math.max(seen?.ms ?? 0, cost.ms), renders: Math.max(seen?.renders ?? 0, cost.renders) });
      }
    }
    const inStepHits: Hit[] = [...perCommit.keys()]
      .filter((c) => stepIndex.has(c))
      .map((c) => ({ commit: c, step: stepIndex.get(c)!, ms: round(perCommit.get(c)!.ms), renders: perCommit.get(c)!.renders, below: {} }));
    const stepsAffected = new Set(inStepHits.map((h) => h.step)).size;
    // The threshold's denominator: the steps in which the component re-rendered at all. Typing into
    // a child that doesn't re-render it can't set its state, so those steps don't dilute the share.
    const stepsConsidered = ctx.steps.filter((s) =>
      s.commits.some((ci) => ctx.trace.commits[ci]?.rendered.some((r) => r.name === component && r.phase === 'update')),
    ).length;
    const extra = n ? inStepHits.length / n : 0;
    const ms = costs(inStepHits, n, (h) => h.ms);
    const renders = costs(inStepHits, n, (h) => h.renders);
    // The finding points at the effect (what the fix removes), and names the setter call's line.
    const location: SourceLocation = { file: source.file.path, line: lineOf(source.file, source.effectCall), snippet: snippetOf(source.file, source.effectCall, 120) };
    const where = `${location.file}:${location.line}`;
    const setterLine = lineOf(source.file, source.call);
    const setterText = setterLine !== location.line ? ` (it calls \`${source.call.expression.getText(source.file.source)}\` on line ${setterLine})` : '';
    const inHook = source.owner !== component ? ` (in ${source.owner})` : '';
    const isReducer = source.hook === 'useReducer';
    // Only the updater form, `setX((prev) => …)`, has no plain value to compute; a value that merely contains an arrow does.
    const codeFor = (s: StateInEffectSource): string | null => {
      const arg = s.call.arguments.length === 1 ? s.call.arguments[0]! : null;
      return s.hook !== 'useReducer' && s.state && arg && !isFunctionValue(arg) ? `const ${s.state} = ${textOf(s.file, arg)};` : null;
    };
    const states = [...new Set(members.map((m) => m.source.state).filter((s): s is string => s !== null))];
    const codes = members.map((m) => codeFor(m.source));
    // One code line per state, only when every state has one.
    const code = codes.every((c) => c !== null) ? codes.join(' ') : null;
    const stateName = states.length > 1 ? `${states.slice(0, -1).join(', ')} and ${states.at(-1)}` : source.state;
    const stateWord = states.length > 1 ? states.map((s) => `\`${s}\``).join(' and ') : source.state ? `\`${source.state}\`` : 'the value';
    const codeText = code && members.length > 1 ? codes.map((c) => `\`${c}\``).join(' ') : code ? `\`${code}\`` : '';
    const id = `state-in-effect:${component}:${source.setter}`;
    const extraText =
      stepsAffected === n
        ? `${times(extra)} extra update per ${ctx.unit.one} (${msText(ms.affected)})`
        : stepsConsidered === n
          ? `an extra update on ${stepsAffected} of ${count(n, ctx.unit.one, ctx.unit.many)} (${msText(ms.affected)} each)`
          : stepsAffected === stepsConsidered
            ? `an extra update every time ${component} re-rendered (${stepsAffected} of ${count(n, ctx.unit.one, ctx.unit.many)}, ${msText(ms.affected)} each)`
            : `an extra update on ${stepsAffected} of the ${stepsConsidered} ${ctx.unit.many} that re-rendered ${component} (${msText(ms.affected)} each)`;
    const fixShort = isReducer
      ? `derive ${stateName ?? 'it'} during render instead of dispatching from ${source.effect}`
      : `compute ${stateName ?? 'it'} during render${code ? `: ${codeText}` : ''}`;
    const fixLong = isReducer
      ? `Derive ${stateWord} during render instead of dispatching from ${source.effect}, and drop that dispatch.`
      : code
        ? `Compute ${stateWord} during render instead: ${codeText}, and remove ${members.length > 1 ? 'their useState calls' : 'its useState'} and the ${source.effect}.`
        : `Compute ${stateWord} during render instead of storing ${members.length > 1 ? 'them' : 'it'} in state from ${source.effect}.`;

    const candidate: Candidate = {
      id,
      rule: 'state-in-effect',
      component,
      hook: { index: hook, state: source.state, setter: source.setter, owner: source.owner },
      location,
      stepsAffected,
      steps: n,
      stepsConsidered,
      // Updates inside a step only: mount follow-ups aren't part of the interaction (nor of the cost).
      commits: inStepHits.map((h) => h.commit),
      msPerStep: ms.mean,
      msPerAffectedStep: ms.affected,
      rendersPerStep: renders.mean,
      rendersPerAffectedStep: renders.affected,
      extraUpdatesPerStep: round(extra),
      fix: { kind: 'compute-in-render', compilerFixes: false },
      texts: {
        summary: `${component} ${isReducer ? 'dispatches to its reducer' : 'sets state'} inside ${source.effect}${inHook} (${where}): ${extraText}. Fix: ${fixShort}. React Compiler doesn't fix this one.`,
        why:
          `${component} ${isReducer ? 'updates its reducer state' : 'copies a value into state'} inside ${source.effect}. React renders ${component}, runs the effect, ` +
          `and then has to render it again with the new ${stateName ?? 'state'}: two updates where one would do.`,
        line: `\`${location.snippet}\` at ${where}${setterText}${inHook}.`,
        fix: `${fixLong} React Compiler doesn't fix this one.`,
      },
    };
    const existing = byId.get(id);
    if (!existing || existing.msPerStep < candidate.msPerStep) byId.set(id, candidate);
  }
  return [...byId.values()];
}
