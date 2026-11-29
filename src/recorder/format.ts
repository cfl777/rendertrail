/**
 * Plain-text pieces for Claude: the steps in words and recording errors. The analysis text is in
 * src/analyzer/text.ts. They must make sense on their own: Claude Code shows nothing else.
 */
import type { RecordError, Step } from '../shared/types.js';

export function describeSteps(steps: readonly Step[]): string {
  return steps
    .map((step) => {
      if (step.action === 'type') {
        const delay = step.delayMs === undefined ? '' : ` (${step.delayMs} ms between letters)`;
        return `type ${JSON.stringify(step.text)} into ${step.target}${delay}`;
      }
      if (step.action === 'click') return `click ${step.target}`;
      return `wait ${step.ms} ms`;
    })
    .join('; ');
}

/** The import a stub line is about: `zustand (imported by store.ts)` → zustand. */
function specOf(stub: string): string {
  return stub.split(' (imported by ')[0] ?? stub;
}

/**
 * Folders projects import from with a tsconfig baseUrl (`components/Button`). A bare import of a file
 * that was sent resolves to it (bundle.ts); one that starts with these and wasn't sent is a missing
 * file, not a package.
 */
const BASE_URL_FOLDERS = new Set([
  'src', 'app', 'pages', 'components', 'features', 'modules', 'views', 'screens', 'layouts', 'lib', 'utils',
  'helpers', 'hooks', 'context', 'contexts', 'store', 'stores', 'state', 'services', 'api', 'types', 'constants',
  'config', 'styles', 'assets', 'ui', 'shared', 'common',
]);

/** A bare import (an npm package), not a relative path, an `@/`/`~/` alias or a baseUrl folder (`components/Button`). */
export function isPackageSpec(spec: string): boolean {
  if (/^(\.|\/|[@~]\/)/.test(spec)) return false;
  const [first, second] = spec.split('/');
  return !(second !== undefined && first !== undefined && BASE_URL_FOLDERS.has(first));
}

export interface StubGroups {
  /** npm packages: the recorder only has react and react-dom. */
  packages: string[];
  /** Files the component imports that weren't sent. */
  files: string[];
  /** Other notes listed with the stubs (a file's own createRoot call that was skipped). */
  notes: string[];
}

export function groupStubs(stubs: readonly string[]): StubGroups {
  const groups: StubGroups = { packages: [], files: [], notes: [] };
  for (const stub of stubs) {
    if (stub.includes('): ')) groups.notes.push(stub);
    else if (isPackageSpec(specOf(stub))) groups.packages.push(stub);
    else groups.files.push(stub);
  }
  return groups;
}

export const STAND_IN_TEXT = 'a component renders only its children, a hook returns an empty stand-in, a function returns nothing';
export const PACKAGES_TEXT =
  "npm packages, replaced with stand-ins because the recorder has only react and react-dom, so what they do isn't recorded " +
  '(if the component needs one to render or update, replace it with a small local version or static data)';
export const FILES_TEXT = "files that weren't sent, replaced with stand-ins (send them if they matter)";

function stubLines(stubs: readonly string[]): string[] {
  if (stubs.length === 0) return ['Stubbed imports: none.'];
  const { packages, files, notes } = groupStubs(stubs);
  const lines = [`Stubbed imports (${STAND_IN_TEXT}):`];
  if (packages.length) lines.push(`  ${PACKAGES_TEXT}:`, ...packages.map((s) => `    - ${s}`));
  if (files.length) lines.push(`  ${FILES_TEXT}:`, ...files.map((s) => `    - ${s}`));
  if (notes.length) lines.push(...notes.map((s) => `  Note: ${s}.`));
  return lines;
}

/** What most likely went wrong, from the errors in the page and the stubs. */
function hints(error: RecordError): string[] {
  if (error.kind !== 'mount' && error.kind !== 'step') return [];
  const out: string[] = [];
  const thrown = error.details.filter((d) => d.startsWith('Uncaught: '));
  const packages = [...new Set(groupStubs(error.stubs).packages.map(specOf))];
  // Not just "context": "reading 'getContext'" (a canvas) isn't about a provider.
  const needsProvider = thrown.some((d) => /provider|must be used within|useContext/i.test(d));
  // What using a stand-in's return value looks like: called, constructed, read or spread.
  const standInFailure = thrown.some((d) => /is not a function|is not a constructor|Cannot read propert(y|ies) of (null|undefined)|is not iterable/.test(d));
  if (packages.length && standInFailure && !needsProvider) {
    out.push(
      `Likely cause: a stand-in for an npm package. Stand-ins return nothing useful when called, so code that uses what they return fails ` +
        `(\`create(…)(…)\`, \`connect(…)(Component)\`, \`createSlice(…).actions\`, \`getRows().map\`). Packages replaced here: ${packages.join(', ')}. ` +
        'Replace what the component needs from them with a small local version or static data in the files you send.',
    );
  }
  if (needsProvider) {
    out.push(
      'The component seems to need a provider from the app (context, router, store). Send a small wrapper component that renders the provider around it, and use the wrapper as the entry.',
    );
  }
  return out;
}

export function formatError(error: RecordError): string {
  const lines = [`Couldn't record the component: ${error.message}`];
  if (error.details.length) lines.push(...error.details.map((d) => `  ${d.replace(/\n/g, '\n  ')}`));
  lines.push(...hints(error));
  lines.push(...stubLines(error.stubs));
  // A missing browser isn't the input's fault: its details already say what to do.
  if (error.kind !== 'browser') lines.push('Fix the input and call inspect_render again.');
  return lines.join('\n');
}
