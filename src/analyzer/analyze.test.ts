import { describe, expect, it } from 'vitest';
import type { Finding, RecordedCommit, RecordedTrace, RenderedComponent, TraceSummary } from '../shared/types.js';
import { laggyFiles, savedTrace } from '../../test/helpers/laggy.js';
import { summarize } from '../recorder/summarize.js';
import { analyze, noteOverlaps } from './index.js';
import { groupSteps } from './steps.js';
import { formatAnalysis } from './text.js';

describe('laggy-search, from saved recorder traces', () => {
  const files = laggyFiles();

  it('unfixed: groups 5 steps (input + follow-up) and leaves the debounce update out', () => {
    const { summary, traces } = savedTrace('SearchPage');
    const steps = groupSteps(traces[0]!, (i) => summary.commits[i]!.renderMs);
    expect(steps.map((s) => s.commits)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
      [9, 10],
    ]);
    expect(steps.every((s) => s.renders === 206)).toBe(true);
  });

  it('unfixed: reports rule 1 for ResultsList.filters, then rule 2 for SearchBox, and nothing else', async () => {
    const { summary, traces } = savedTrace('SearchPage');
    const a = await analyze({ summary, traces, files });
    expect(a.findings.map((f) => f.id)).toEqual(['unstable-prop:ResultsList:filters', 'state-in-effect:SearchBox:setCharCount']);

    const [rule1, rule2] = a.findings;
    expect(rule1).toMatchObject({
      rank: 1,
      component: 'ResultsList',
      prop: { name: 'filters', type: 'object' },
      location: { file: 'SearchPage.tsx', line: 19, snippet: "filters={{ sort: 'recent', tags }}" },
      stepsAffected: 5,
      steps: 5,
      commits: [1, 3, 5, 7, 9],
      rendersPerStep: 201,
      rendersPerAffectedStep: 201,
      below: { ResultRow: 200 },
      fix: { kind: 'useMemo', compilerFixes: true },
    });
    expect(rule1!.otherLocations).toBeUndefined();
    expect(rule1!.msPerStep).toBeGreaterThan(10);
    expect(rule1!.texts.fix).toContain("const filters = useMemo(() => ({ sort: 'recent', tags }), [tags]);");
    expect(rule1!.texts.fix).toContain('then pass `filters={filters}`');
    expect(rule1!.texts.fix).toContain('React Compiler would do this automatically');
    expect(rule1!.texts.why).toContain('memo only skips a render when every prop is the same object as last time');

    expect(rule2).toMatchObject({
      rank: 2,
      component: 'SearchBox',
      hook: { index: 0, state: 'charCount', setter: 'setCharCount', owner: 'SearchBox' },
      location: { file: 'SearchBox.tsx', line: 10 },
      stepsAffected: 5,
      extraUpdatesPerStep: 1,
      fix: { kind: 'compute-in-render', compilerFixes: false },
    });
    expect(rule2!.texts.fix).toContain('const charCount = value.length;');
    expect(rule2!.texts.fix).toContain("React Compiler doesn't fix this one");

    const k = a.keystroke;
    expect(k).toMatchObject({ unit: 'letter', label: 'Typing "hello" (5 letters)', caption: 'typed “hello” into SearchPage', steps: 5, overBudget: true });
    expect(k.headline).toBe("Every letter you type re-renders 201 components that didn't change: ResultsList and 200 × ResultRow.");
    expect(k.subline).toMatch(/^Each keystroke takes [\d.]+ ms\. Typing feels smooth .* so this feels laggy\.$/);
    // The time bar: waste and the rest come from the same per-run numbers, so the rest isn't hidden.
    expect(k.wastedMsPerStep).toBeGreaterThan(10);
    expect(k.restMsPerStep).toBeGreaterThan(0);
    expect(k.wastedMsPerStep + k.restMsPerStep).toBeCloseTo(k.msPerStep, 1);
    expect(k.tree.map((r) => [r.name, r.label])).toEqual([
      ['SearchPage', 'state-origin'],
      ['Header', 'nothing-changed'],
      ['SearchBox', 'needed'],
      ['ResultsList', 'memo-broken'],
      ['Sidebar', 'skipped'],
    ]);
    expect(k.tree.find((r) => r.name === 'ResultsList')).toMatchObject({ depth: 2, below: { ResultRow: 200 } });
  });

  it('fixed: rule 1 is gone, rule 2 is still there', async () => {
    const { summary, traces } = savedTrace('SearchPage.fixed');
    const a = await analyze({ summary, traces, files });
    expect(a.findings.map((f) => f.id)).toEqual(['state-in-effect:SearchBox:setCharCount']);
    expect(a.keystroke.overBudget).toBe(false);
    expect(a.keystroke.wastedMsPerStep).toBe(0);
    expect(a.keystroke.tree.filter((r) => r.label === 'skipped').map((r) => r.name)).toEqual(['ResultsList', 'Sidebar']);
  });

  it('unfixed: a run that recorded an extra update does not move time between findings', async () => {
    // Seen on CI: a run recorded one more update than run 1, so from there on its input updates sat
    // at run 1's follow-up indexes. Timings must only come from runs that line up with run 1.
    const { summary: saved, traces } = savedTrace('SearchPage');
    const first = traces[0]!;
    const shifted = (): RecordedTrace => {
      const extra = first.commits[2]!; // a second follow-up after the first letter
      const commits = [...first.commits.slice(0, 3), extra, ...first.commits.slice(3)].map((c, index) => ({ ...c, index }));
      return { ...first, commits };
    };
    const runs = [first, shifted(), shifted()];
    const summary = summarize(runs, { ...saved, pageErrors: [] });
    expect(summary.stable).toBe(false);
    const a = await analyze({ summary, traces: runs, files });
    expect(a.findings.map((f) => f.id)).toEqual(['unstable-prop:ResultsList:filters', 'state-in-effect:SearchBox:setCharCount']);
    expect(a.findings[0]!.msPerStep).toBeGreaterThan(10);
    expect(a.findings[1]!.msPerStep).toBeLessThan(1);
  });

  it('writes a text result that stands alone', async () => {
    const { summary, traces } = savedTrace('SearchPage');
    const a = await analyze({ summary, traces, files });
    const text = formatAnalysis({ summary, steps: a.steps, findings: a.allFindings, keystroke: a.keystroke, runId: 'r_abc123' });
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^Typing "hello" \(5 letters\): [\d.]+ ms per letter, over the 16\.7 ms frame budget\.$/);
    expect(lines[1]).toMatch(
      /^1\. ResultsList \(memo\) re-renders with 200 ResultRow below it on every letter: prop `filters` is a new object each render with the same value, created at SearchPage\.tsx:19\. Wasted: about [\d.]+ ms per letter\. Fix: wrap it in useMemo/,
    );
    expect(text).toMatch(/\n2\. SearchBox sets state inside useEffect \(SearchBox\.tsx:10\): one extra update per letter/);
    expect(text).toContain('Run id: r_abc123. To check a fix, call inspect_render again with the changed files and baselineRunId "r_abc123".');
    expect(text).toContain('Render counts were identical in all 3 runs.');
    expect(text).toContain('12 updates: 1 mount, 5 steps after input (10 updates), 1 later');
    expect(text.slice(0, text.indexOf('Run id:'))).not.toMatch(/Header|Layout|Sidebar|useDebounce|setDebounced/);
  });

  it('drops the baseline hint when the run could not be saved', async () => {
    const { summary, traces } = savedTrace('SearchPage');
    const a = await analyze({ summary, traces, files });
    const text = formatAnalysis({ summary, steps: a.steps, findings: a.allFindings, keystroke: a.keystroke, runId: 'r_abc123', saveError: 'EACCES' });
    expect(text).toContain("This run couldn't be saved (EACCES), so it can't be used as a baseline");
    expect(text).not.toContain('r_abc123');
  });
});

// ---------------------------------------------------------------------------
// Synthetic traces
// ---------------------------------------------------------------------------

function r(name: string, parentIndex: number | null, extra: Partial<RenderedComponent> = {}): RenderedComponent {
  return { name, phase: 'update', memo: false, parent: null, parentIndex, selfMs: 0, totalMs: 0, changedProps: [], changedState: [], changedContext: [], ...extra };
}

/** Fills in `parent` names from parentIndex. */
function commit(index: number, inputSeq: number, rendered: RenderedComponent[], renderMs = rendered[0]?.totalMs ?? 0): RecordedCommit {
  const named = rendered.map((x) => ({ ...x, parent: x.parentIndex === null ? null : (rendered[x.parentIndex]?.name ?? null) }));
  return { index, at: index * 100, doneAt: index * 100 + 1, inputSeq, trigger: index === 0 ? 'mount' : 'input', renderMs, rendered: named };
}

function summaryOf(trace: RecordedTrace, steps: TraceSummary['steps']): TraceSummary {
  return {
    entry: 'App.tsx',
    exportName: 'App',
    reactVersion: '19.3.1',
    browser: 'Chrome',
    steps,
    runs: 1,
    stable: true,
    instability: [],
    commitCount: trace.commits.length,
    truncated: false,
    commits: trace.commits.map((c) => ({ index: c.index, trigger: c.trigger, renderMs: c.renderMs, renderMsRuns: [c.renderMs], rendered: [] })),
    rendersAfterMount: {},
    timings: { mountMs: 0, inputCommits: 0, inputMedianMs: 0, followUpCommits: 0, laterCommits: 0, frameBudgetMs: 16.7 },
    stubs: [],
    timerResolutionMs: 0.1,
    pageErrors: [],
  };
}

const clicks = (n: number): TraceSummary['steps'] => Array.from({ length: n }, () => ({ action: 'click' as const, target: 'ul' }));
const file = (lines: string[], path = 'App.tsx') => ({ path, content: lines.join('\n') });
const origin = (hook = 0) => ({ changedState: [{ hook, from: '0', to: '1' }] });
const unchanged = (name: string, type = 'object') => ({ memo: true, changedProps: [{ name, sameValue: true, type }] });

async function run(trace: RecordedTrace, steps: TraceSummary['steps'], files: { path: string; content: string }[]) {
  const summary = summaryOf(trace, steps);
  const a = await analyze({ summary, traces: [trace], files });
  return { a, text: formatAnalysis({ summary, steps: a.steps, findings: a.allFindings, keystroke: a.keystroke, runId: 'r_aaaa' }) };
}

const APP = file([
  "import { memo, useState } from 'react';",
  'const Row = memo(function Row(props: { onPick: () => void; label: string }) { return <li>{props.label}</li>; });',
  'export function App() {',
  '  const [n, setN] = useState(0);',
  '  return <ul onClick={() => setN(n + 1)}><Row onPick={() => console.log(n)} label="a" /></ul>;',
  '}',
]);

/** App re-renders on each click; Row (memo) gets `wasteOn(i)` ms of waste on click i. */
function clickTrace(clickCount: number, wasteOn: (i: number) => number, propType = 'function'): RecordedTrace {
  const commits = [commit(0, 0, [r('App', null, { phase: 'mount', totalMs: 1 }), r('Row', 0, { phase: 'mount', memo: true })])];
  for (let i = 1; i <= clickCount; i += 1) {
    const ms = wasteOn(i);
    commits.push(
      commit(
        i,
        i * 2,
        ms > 0
          ? [r('App', null, { totalMs: ms + 0.1, ...origin() }), r('Row', 0, { totalMs: ms, ...unchanged('onPick', propType) })]
          : [r('App', null, { totalMs: 0.1, ...origin() })],
      ),
    );
  }
  return { commits, errors: [], truncated: false };
}

describe('rule 1', () => {
  it('reports an inline function prop (confirmed from source) at 1 ms or more per step', async () => {
    const { a } = await run(clickTrace(3, () => 2), clicks(3), [APP]);
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0]).toMatchObject({ id: 'unstable-prop:Row:onPick', component: 'Row', prop: { name: 'onPick', type: 'function' }, fix: { kind: 'useCallback' }, location: { line: 5 } });
    expect(a.keystroke.unit).toBe('click');
    expect(a.keystroke.headline).toBe("Every click re-renders Row, which didn't change.");
  });

  it('skips it under 1 ms per step and says so', async () => {
    const { a, text } = await run(clickTrace(3, () => 0.5), clicks(3), [APP]);
    expect(a.findings).toEqual([]);
    expect(text).toContain('No main problem found: ');
    expect(text).toMatch(/Raw cost per click \(median of 3 clicks\): 0\.6 ms, 2 component renders\./);
  });

  it('thresholds on the mean: 40 ms on 2 of 5 clicks is reported, with the cost of an affected click', async () => {
    const { a, text } = await run(clickTrace(5, (i) => (i === 2 || i === 4 ? 40 : 0)), clicks(5), [APP]);
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0]).toMatchObject({ stepsAffected: 2, steps: 5, msPerStep: 16, msPerAffectedStep: 40 });
    expect(text).toContain('Wasted: on 2 of 5 clicks, about 40 ms each.');
    expect(a.keystroke.headline).toBe("On 2 of 5 clicks, it re-renders Row, which didn't change.");
  });

  it('points at the line that computes a local value with a call, not the line that passes it (react.dev useMemo)', async () => {
    const list = file([
      "import { memo, useState } from 'react';",
      "import { filterTodos } from './utils';",
      'const Row = memo(function Row(props: { onPick: unknown[] }) { return <li />; });',
      'export function App({ todos, tab }: { todos: string[]; tab: string }) {',
      '  const [n, setN] = useState(0);',
      '  const visibleTodos = filterTodos(todos, tab);',
      '  return (',
      '    <ul onClick={() => setN(n + 1)}>',
      '      <Row onPick={visibleTodos} />',
      '    </ul>',
      '  );',
      '}',
    ]);
    const { a } = await run(clickTrace(3, () => 2, 'array'), clicks(3), [list]);
    expect(a.findings).toHaveLength(1);
    const f = a.findings[0]!;
    expect(f.location).toEqual({ file: 'App.tsx', line: 6, snippet: 'visibleTodos = filterTodos(todos, tab)' });
    expect(f.texts.summary).toContain('created at App.tsx:6');
    expect(f.texts.fix).toContain('const visibleTodos = useMemo(() => filterTodos(todos, tab), [todos, tab]);');
  });

  it('skips a function prop the source does not show as created in a render (it may capture new values)', async () => {
    const passed = file([
      "import { memo, useState } from 'react';",
      'const Row = memo(function Row(props: { onPick: () => void }) { return <li />; });',
      'export function App({ handler }: { handler: () => void }) {',
      '  const [n, setN] = useState(0);',
      '  return <ul onClick={() => setN(n + 1)}><Row onPick={handler} /></ul>;',
      '}',
    ]);
    const { a } = await run(clickTrace(3, () => 2), clicks(3), [passed]);
    expect(a.findings).toEqual([]);
  });

  it('counts a recursive memo tree once: nested hits are inside their ancestor, siblings are separate', async () => {
    const tree = file([
      "import { memo, useState } from 'react';",
      'const Leaf = () => <i />;',
      'const TreeNode = memo(function TreeNode({ depth, style }: { depth: number; style: object }) {',
      '  return <b>{depth > 0 && <TreeNode depth={depth - 1} style={{ a: 1 }} />}<Leaf /></b>;',
      '});',
      'export function App() {',
      '  const [n, setN] = useState(0);',
      '  return <div onClick={() => setN(n + 1)}><TreeNode depth={2} style={{ a: 1 }} /><TreeNode depth={1} style={{ a: 1 }} /></div>;',
      '}',
    ]);
    // App → TreeNode a → TreeNode b → Leaf; App → TreeNode c → Leaf. a and c each re-render for nothing; b is inside a.
    const step = (i: number) =>
      commit(
        i,
        i * 2,
        [
          r('App', null, { totalMs: 10, ...origin() }),
          r('TreeNode', 0, { totalMs: 6, ...unchanged('style') }),
          r('TreeNode', 1, { totalMs: 3, ...unchanged('style') }),
          r('Leaf', 2, { totalMs: 1 }),
          r('TreeNode', 0, { totalMs: 3, ...unchanged('style') }),
          r('Leaf', 4, { totalMs: 1 }),
        ],
        10,
      );
    const trace: RecordedTrace = { commits: [commit(0, 0, [r('App', null, { phase: 'mount' })]), step(1), step(2)], errors: [], truncated: false };
    const { a } = await run(trace, clicks(2), [tree]);
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0]).toMatchObject({ component: 'TreeNode', msPerStep: 9, rendersPerStep: 5, below: { TreeNode: 1, Leaf: 2 } });
  });

  it('follows a prop passed through a component up to where it is created', async () => {
    const files = [
      file([
        "import { useState } from 'react';",
        "import { Mid } from './Mid';",
        'export function App() {',
        '  const [n, setN] = useState(0);',
        '  return <div onClick={() => setN(n + 1)}><Mid filters={{ a: 1 }} n={n} /></div>;',
        '}',
      ]),
      file(
        [
          "import { memo } from 'react';",
          "const List = memo(function List({ filters }: { filters: object }) { return <ul />; });",
          'export function Mid({ filters, n }: { filters: object; n: number }) {',
          '  return <section>{n}<List filters={filters} /></section>;',
          '}',
        ],
        'Mid.tsx',
      ),
    ];
    const step = (i: number) =>
      commit(i, i * 2, [
        r('App', null, { totalMs: 5, ...origin() }),
        r('Mid', 0, { totalMs: 4.9, changedProps: [{ name: 'n', sameValue: false, type: 'number' }, { name: 'filters', sameValue: true, type: 'object' }] }),
        r('List', 1, { totalMs: 4.8, ...unchanged('filters') }),
      ]);
    const trace: RecordedTrace = { commits: [commit(0, 0, [r('App', null, { phase: 'mount' })]), step(1), step(2)], errors: [], truncated: false };
    const { a } = await run(trace, clicks(2), files);
    expect(a.findings[0]).toMatchObject({ component: 'List', location: { file: 'App.tsx', line: 5, snippet: 'filters={{ a: 1 }}' }, fix: { kind: 'useMemo' } });
    expect(a.findings[0]!.texts.summary).toContain('created at App.tsx:5 and passed down through Mid');
    expect(a.findings[0]!.texts.fix).toContain('const filters = useMemo(() => ({ a: 1 }), []);');

    // Without App.tsx, the files can't show where it's created.
    const midOnly = { ...summaryOf(trace, clicks(2)), entry: 'Mid.tsx', exportName: 'Mid' };
    const b = await analyze({ summary: midOnly, traces: [trace], files: [files[1]!] });
    expect(b.findings[0]).toMatchObject({ component: 'List', location: { file: 'Mid.tsx', line: 4 }, fix: { kind: 'useMemo' } });
    expect(b.findings[0]!.texts.summary).toContain("passed in from Mid's parent");
    expect(b.findings[0]!.texts.fix).toContain('Make it stable where it is created');
    expect(b.findings[0]!.texts.fix).not.toContain('const filters');
  });

  it('prefers the inline use when a component is used twice (one memoized, one inline) and lists the other place', async () => {
    const twice = file([
      "import { memo, useMemo, useState } from 'react';",
      'const Row = memo(function Row({ style }: { style: object }) { return <li />; });',
      'export function App() {',
      '  const [n, setN] = useState(0);',
      '  const memoed = useMemo(() => ({ a: 1 }), []);',
      '  return <ul onClick={() => setN(n + 1)}><Row style={memoed} /><Row style={{ a: 2 }} /></ul>;',
      '}',
    ]);
    const { a } = await run(retarget(clickTrace(3, () => 2, 'object'), 'style'), clicks(3), [twice]);
    expect(a.findings[0]).toMatchObject({ fix: { kind: 'useMemo' }, location: { line: 6, snippet: 'style={{ a: 2 }}' } });
    expect(a.findings[0]!.otherLocations).toEqual([{ file: 'App.tsx', line: 6, snippet: 'style={memoed}' }]);
  });

  it("doesn't say to move a value out when it reads the .map callback's item, nor give hook code inside the callback", async () => {
    const mapped = file([
      "import { memo, useState } from 'react';",
      'const Row = memo(function Row({ style }: { style: object }) { return <li />; });',
      'export function App({ items }: { items: { id: number; color: string }[] }) {',
      '  const [n, setN] = useState(0);',
      '  return <ul onClick={() => setN(n + 1)}>{items.map((item) => <Row key={item.id} style={{ color: item.color }} />)}</ul>;',
      '}',
    ]);
    const { a } = await run(retarget(clickTrace(3, () => 2, 'object'), 'style'), clicks(3), [mapped]);
    const f = a.findings[0]!;
    expect(f).toMatchObject({ fix: { kind: 'useMemo' }, location: { line: 5 } });
    expect(f.texts.fix).not.toContain('move it outside');
    expect(f.texts.fix).not.toContain('useMemo(() =>');
  });
});

/** The click trace with Row's changed prop renamed. */
function retarget(trace: RecordedTrace, prop: string): RecordedTrace {
  return {
    ...trace,
    commits: trace.commits.map((c) => ({ ...c, rendered: c.rendered.map((x) => ({ ...x, changedProps: x.changedProps.map((p) => ({ ...p, name: prop })) })) })),
  };
}

describe('rule 2', () => {
  function followUps(onSteps: number[], extra: (i: number) => RenderedComponent[]): RecordedTrace {
    const commits: RecordedCommit[] = [commit(0, 0, [r('App', null, { phase: 'mount' })])];
    for (let i = 1; i <= 4; i += 1) {
      commits.push(commit(commits.length, i * 2, [r('App', null, { totalMs: 1, ...origin() }), ...extra(i).map((x) => ({ ...x, changedState: [] }))]));
      if (onSteps.includes(i)) commits.push(commit(commits.length, i * 2, extra(i), extra(i).reduce((s, x) => s + x.totalMs, 0)));
    }
    return { commits, errors: [], truncated: false };
  }

  // The denominator is the steps in which the component re-rendered: typing into a child (its own
  // state) doesn't re-render App, so those steps don't dilute rule 2 (react.dev TodoList, typing then clicking).
  const CHILD_TYPING = [
    file([
      "import { useEffect, useState } from 'react';",
      'function Draft() { const [t, setT] = useState(""); return <input value={t} onChange={(e) => setT(e.target.value)} />; }',
      'export function App() {',
      '  const [n, setN] = useState(0);',
      '  const [m, setM] = useState(0);',
      '  useEffect(() => { setM(n * 2); }, [n]);',
      '  return <><Draft /><button onClick={() => setN(n + 1)}>{m}</button></>;',
      '}',
    ]),
  ];
  /** 6 steps: on steps in `appOn` App re-renders (and its effect follows up when in `followOn`), else only Draft does. */
  function childTyping(appOn: number[], followOn: number[]): RecordedTrace {
    const commits: RecordedCommit[] = [commit(0, 0, [r('App', null, { phase: 'mount' }), r('Draft', 0, { phase: 'mount' })])];
    for (let i = 1; i <= 6; i += 1) {
      if (!appOn.includes(i)) {
        commits.push(commit(commits.length, i * 2, [r('Draft', null, { totalMs: 0.1, changedState: [{ hook: 0, from: '""', to: '"a"' }] })]));
        continue;
      }
      commits.push(commit(commits.length, i * 2, [r('App', null, { totalMs: 0.4, ...origin() }), r('Draft', 0, { totalMs: 0.1 })]));
      if (followOn.includes(i)) commits.push(commit(commits.length, i * 2, [r('App', null, { totalMs: 0.3, changedState: [{ hook: 1, from: '0', to: '2' }] })], 0.3));
    }
    return { commits, errors: [], truncated: false };
  }

  it('counts over the steps in which the component re-rendered: every time on 2 of 6 steps is reported', async () => {
    const { a, text } = await run(childTyping([5, 6], [5, 6]), clicks(6), CHILD_TYPING);
    expect(a.findings.map((f) => [f.id, f.stepsAffected, f.stepsConsidered, f.steps])).toEqual([['state-in-effect:App:setM', 2, 2, 6]]);
    expect(text).toContain('App sets state inside useEffect (App.tsx:6): an extra update every time App re-rendered (2 of 6 clicks, 0.3 ms each).');
  });

  it('names the denominator when the effect follows only some of those steps', async () => {
    const { a, text } = await run(childTyping([2, 4, 6], [4, 6]), clicks(6), CHILD_TYPING);
    expect(a.findings.map((f) => [f.stepsAffected, f.stepsConsidered])).toEqual([[2, 3]]);
    expect(text).toContain('an extra update on 2 of the 3 clicks that re-rendered App (0.3 ms each)');
  });

  it('stays silent under 2 affected steps, even when that is every step the component re-rendered in', async () => {
    const { a } = await run(childTyping([6], [6]), clicks(6), CHILD_TYPING);
    expect(a.findings).toEqual([]);
  });

  it('reports a single click whose effect sets state: an interaction of one step needs one hit', async () => {
    const files = [
      file([
        "import { useEffect, useState } from 'react';",
        'export function App() {',
        '  const [n, setN] = useState(0);',
        '  const [m, setM] = useState(0);',
        '  useEffect(() => { setM(n * 2); }, [n]);',
        '  return <button onClick={() => setN(n + 1)}>{m}</button>;',
        '}',
      ]),
    ];
    const trace: RecordedTrace = {
      commits: [
        commit(0, 0, [r('App', null, { phase: 'mount' })]),
        commit(1, 2, [r('App', null, { totalMs: 1, ...origin() })]),
        commit(2, 2, [r('App', null, { totalMs: 0.5, changedState: [{ hook: 1, from: '0', to: '2' }] })], 0.5),
      ],
      errors: [],
      truncated: false,
    };
    const { a, text } = await run(trace, clicks(1), files);
    expect(a.findings.map((f) => [f.id, f.stepsAffected, f.steps])).toEqual([['state-in-effect:App:setM', 1, 1]]);
    expect(text).toContain('App sets state inside useEffect');
  });

  it('counts only on at least half of the steps (all of them re-render App here)', async () => {
    const files = [
      file([
        "import { useEffect, useState } from 'react';",
        'export function App() {',
        '  const [n, setN] = useState(0);',
        '  const [m, setM] = useState(0);',
        '  useEffect(() => { if (n % 3 === 0) setM(n); }, [n]);',
        '  return <button onClick={() => setN(n + 1)}>{m}</button>;',
        '}',
      ]),
    ];
    const extra = () => [r('App', null, { totalMs: 0.5, changedState: [{ hook: 1, from: '0', to: '1' }] })];
    expect((await run(followUps([1], extra), clicks(4), files)).a.findings).toEqual([]);
    const found = (await run(followUps([1, 3], extra), clicks(4), files)).a.findings;
    expect(found.map((f) => [f.id, f.stepsAffected, f.steps])).toEqual([['state-in-effect:App:setM', 2, 4]]);
  });

  it('charges two components that set state in the same update only for their own re-render', async () => {
    const files = [
      file([
        "import { useEffect, useState } from 'react';",
        'function A({ v }: { v: number }) { const [x, setX] = useState(0); useEffect(() => setX(v), [v]); return <i>{x}</i>; }',
        'function B({ v }: { v: number }) { const [y, setY] = useState(0); useEffect(() => setY(v), [v]); return <b>{y}</b>; }',
        'export function App() { const [v, setV] = useState(0); return <p onClick={() => setV(v + 1)}><A v={v} /><B v={v} /></p>; }',
      ]),
    ];
    const extra = () => [
      r('A', null, { totalMs: 1, changedState: [{ hook: 0, from: '0', to: '1' }] }),
      r('B', null, { totalMs: 3, changedState: [{ hook: 0, from: '0', to: '1' }] }),
    ];
    const { a } = await run(followUps([1, 2, 3, 4], extra), clicks(4), files);
    const byComponent = Object.fromEntries(a.findings.map((f) => [f.component, f.msPerStep]));
    expect(byComponent).toEqual({ A: 1, B: 3 });
  });

  it('reports two setters called in the same effect as one finding, costed once (react.dev EditContact)', async () => {
    const files = [
      file([
        "import { useEffect, useState } from 'react';",
        'export function App({ saved }: { saved: { name: string; email: string } }) {',
        '  const [name, setName] = useState(saved.name);',
        '  const [email, setEmail] = useState(saved.email);',
        '  useEffect(() => {',
        '    setName(saved.name);',
        '    setEmail(saved.email);',
        '  }, [saved]);',
        '  return <p>{name} {email}</p>;',
        '}',
      ]),
    ];
    const extra = () => [r('App', null, { totalMs: 0.5, changedState: [{ hook: 0, from: '"a"', to: '"b"' }, { hook: 1, from: '"c"', to: '"d"' }] })];
    const { a } = await run(followUps([1, 2, 3, 4], extra), clicks(4), files);
    expect(a.findings).toHaveLength(1);
    const f = a.findings[0]!;
    expect(f).toMatchObject({ id: 'state-in-effect:App:setName', location: { line: 5 }, msPerStep: 0.5, stepsAffected: 4, extraUpdatesPerStep: 1 });
    expect(f.texts.summary).toContain('Fix: compute name and email during render: `const name = saved.name;` `const email = saved.email;`.');
    expect(f.texts.fix).toContain('Compute `name` and `email` during render instead');
    expect(f.texts.fix).toContain('remove their useState calls');
  });

  it('gives no `const s = …` code for a useReducer dispatch, and says to derive it instead', async () => {
    const files = [
      file([
        "import { useEffect, useReducer, useState } from 'react';",
        'export function App() {',
        '  const [v, setV] = useState(0);',
        '  const [s, dispatch] = useReducer(reducer, { v: 0 });',
        "  useEffect(() => { dispatch({ type: 'set', v }); }, [v]);",
        '  return <button onClick={() => setV(v + 1)}>{s.v}</button>;',
        '}',
      ]),
    ];
    const extra = () => [r('App', null, { totalMs: 0.5, changedState: [{ hook: 1, from: '0', to: '1' }] })];
    const { a } = await run(followUps([1, 2, 3, 4], extra), clicks(4), files);
    const f = a.findings[0]!;
    expect(f).toMatchObject({ id: 'state-in-effect:App:dispatch', hook: { setter: 'dispatch', state: 's' } });
    expect(f.texts.fix).toContain('Derive `s` during render instead of dispatching from useEffect');
    expect(f.texts.fix).not.toContain('const s =');
    expect(f.texts.summary).toContain('dispatches to its reducer inside useEffect');
  });
});

describe('notes in the text', () => {
  it('shows the no-network note as its own line, not under "Errors in the page"', async () => {
    const trace = clickTrace(2, () => 0);
    const summary = { ...summaryOf(trace, clicks(2)), pageErrors: ['No network: the recorded page has no network access, so these requests failed: GET /api/x.', 'Uncaught: boom'] };
    const a = await analyze({ summary, traces: [trace], files: [APP] });
    const lines = formatAnalysis({ summary, steps: a.steps, findings: a.allFindings, keystroke: a.keystroke, runId: 'r_aaaa' }).split('\n');
    expect(lines).toContain('No network: the recorded page has no network access, so these requests failed: GET /api/x.');
    expect(lines).toContain('Errors in the page: Uncaught: boom');
  });

  it('lists npm packages apart from files that were not sent, and the skipped createRoot as a note', async () => {
    const trace = clickTrace(2, () => 0);
    const summary = {
      ...summaryOf(trace, clicks(2)),
      stubs: ['./missing (imported by App.tsx)', 'zustand (imported by App.tsx)', "react-dom/client (imported by main.tsx): its createRoot call while the files load does nothing; the entry's export is mounted instead"],
    };
    const a = await analyze({ summary, traces: [trace], files: [APP] });
    const text = formatAnalysis({ summary, steps: a.steps, findings: a.allFindings, keystroke: a.keystroke, runId: 'r_aaaa' });
    expect(text).toMatch(/^Stubbed imports, npm packages, replaced with stand-ins because the recorder has only react and react-dom.*: zustand \(imported by App\.tsx\)\.$/m);
    expect(text).toMatch(/^Stubbed imports, files that weren't sent, replaced with stand-ins \(send them if they matter\): \.\/missing \(imported by App\.tsx\)\.$/m);
    expect(text).toMatch(/^Note: react-dom\/client \(imported by main\.tsx\): its createRoot call while the files load does nothing/m);
  });
});

describe('no input', () => {
  it('says so when no input update was recorded', async () => {
    const trace: RecordedTrace = { commits: [commit(0, 0, [r('App', null, { phase: 'mount' })])], errors: [], truncated: false };
    const { a, text } = await run(trace, [{ action: 'wait', ms: 100 }], []);
    expect(a.steps).toEqual([]);
    expect(a.keystroke.headline).toContain('No updates after input');
    expect(text.split('\n')[0]).toBe('wait 100 ms: no update followed an input event, so there is no cost per step to report.');
  });
});

describe('noteOverlaps', () => {
  const finding = (over: Partial<Finding>): Finding =>
    ({ id: 'x', rule: 'unstable-prop', rank: 1, component: 'X', commits: [], texts: { summary: 'S.', why: '', line: '', fix: '' }, ...over }) as Finding;

  it('names only listed rule 1 findings that share an update, by number, and appends the note', () => {
    const effect = finding({ id: 'e', rule: 'state-in-effect', rank: 2, component: 'Page', commits: [2, 4] });
    const shown = finding({ id: 'a', rank: 1, component: 'Matrix', commits: [1, 2, 3, 4] });
    const cut = finding({ id: 'b', rank: 4, component: 'Hidden', commits: [2] });
    const elsewhere = finding({ id: 'c', rank: 3, component: 'Other', commits: [1, 3] });
    const out = noteOverlaps([shown, effect, elsewhere, cut]);
    expect(out[1]!.texts.summary).toBe("S. Its extra update also re-renders Matrix (finding 1) for nothing, so part of its time is the same waste: don't add the two up.");
    expect(out[0]).toBe(shown);
  });

  it('leaves a summary alone when no listed finding overlaps, whatever its wording', () => {
    const effect = finding({ id: 'e', rule: 'state-in-effect', rank: 1, commits: [2], texts: { summary: 'no fix part here', why: '', line: '', fix: '' } });
    expect(noteOverlaps([effect, finding({ rank: 4, commits: [2] })])[0]!.texts.summary).toBe('no fix part here');
  });
});
