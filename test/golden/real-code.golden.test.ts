/**
 * Recorder fixes found by the real-code check (docs/real-code-check.md), in a real browser: they
 * depend on how Chrome orders events, when effects run and what the page can load.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { analyze } from '../../src/analyzer/index.js';
import { warmBrowser } from '../../src/recorder/browser.js';
import { formatError } from '../../src/recorder/format.js';
import { recordRender } from '../../src/recorder/index.js';
import { LIMITS } from '../../src/recorder/limits.js';
import { InspectRenderInputSchema, type Step } from '../../src/shared/types.js';
import { laggyFiles } from '../helpers/laggy.js';

afterAll(() => warmBrowser.close());

function input(files: Record<string, string>, entry: string, steps: Step[], exportName = 'default') {
  return InspectRenderInputSchema.parse({
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
    entry,
    exportName,
    steps,
  });
}

// react.dev "You Might Not Need an Effect": a checkbox whose change an effect copies into state.
const TODOS = `
import { useEffect, useState } from 'react';
const ALL = ['a', 'b', 'c'];
export default function TodoList() {
  const [showActive, setShowActive] = useState(false);
  const [visible, setVisible] = useState(ALL);
  useEffect(() => {
    setVisible(showActive ? ALL.slice(1) : ALL);
  }, [showActive]);
  return (
    <>
      <input type="checkbox" checked={showActive} onChange={(e) => setShowActive(e.target.checked)} />
      <ul>{visible.map((t) => <li key={t}>{t}</li>)}</ul>
    </>
  );
}
`;

describe('real-code fixes', () => {
  it('keeps the update an effect starts after a checkbox click in the same step, also after the last click', async () => {
    const steps: Step[] = [
      { action: 'click', target: 'input[type=checkbox]' },
      { action: 'click', target: 'input[type=checkbox]' },
      { action: 'click', target: 'input[type=checkbox]' },
    ];
    const req = input({ 'App.tsx': TODOS }, 'App.tsx', steps);
    const result = await recordRender(req);
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    const analysis = await analyze({ summary: result.summary, traces: result.traces, files: req.files });
    // Each click: the input update and the effect's follow-up. The checkbox's late `input` event used
    // to split them, and the last follow-up came after the recording stopped.
    expect(analysis.steps.map((s) => s.commits.length)).toEqual([2, 2, 2]);
    expect(analysis.findings.map((f) => [f.id, f.stepsAffected, f.steps])).toEqual([['state-in-effect:TodoList:setVisible', 3, 3]]);
  });

  it("mounts the entry's export once when the file also mounts itself with createRoot", async () => {
    const main = [
      `import { StrictMode, useState } from 'react';`,
      `import ReactDOM from 'react-dom/client';`,
      `export function App() {`,
      `  const [n, setN] = useState(0);`,
      `  return <button id="inc" onClick={() => setN(n + 1)}>{n}</button>;`,
      `}`,
      `ReactDOM.createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);`,
    ].join('\n');
    const result = await recordRender(input({ 'main.tsx': main }, 'main.tsx', [{ action: 'click', target: '#inc' }], 'App'));
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    expect(result.summary.rendersAfterMount).toEqual({ App: 1 });
    expect(result.summary.stubs).toEqual(["react-dom/client (imported by main.tsx): its createRoot call while the files load does nothing; the entry's export is mounted instead"]);
  });

  it('fails fast and points at the package stand-in when module code uses one (zustand)', async () => {
    const files = {
      'store.ts': `import { create } from 'zustand';\nexport const useCart = create(() => ({ items: [] as string[] }));`,
      'Cart.tsx': `import { useCart } from './store';\nexport default function Cart() { const items = useCart((s) => s.items); return <p>{items.length}</p>; }`,
    };
    const started = performance.now();
    const result = await recordRender(input(files, 'Cart.tsx', [{ action: 'wait', ms: 10 }]));
    // Not the mount timeout: a fast fail after the short grace (the warm browser is already up).
    expect(performance.now() - started).toBeLessThan(LIMITS.actionTimeoutMs);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('mount');
    const text = formatError(result.error);
    expect(text).toContain('useCart is not a function');
    expect(text).toContain('Packages replaced here: zustand.');
  });

  it('says the page has no network when a step fails because data never arrived', async () => {
    const app = [
      `import { useEffect, useState } from 'react';`,
      `export default function Users() {`,
      `  const [users, setUsers] = useState<string[] | null>(null);`,
      `  useEffect(() => { fetch('/api/users').then((r) => r.json()).then(setUsers, () => {}); }, []);`,
      `  if (!users) return <p>Loading</p>;`,
      `  return <input aria-label="Search" />;`,
      `}`,
    ].join('\n');
    const result = await recordRender(input({ 'Users.tsx': app }, 'Users.tsx', [{ action: 'type', target: 'input[aria-label="Search"]', text: 'a' }]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('step');
    expect(result.error.details[0]).toMatch(/^No network: the recorded page has no network access, so these requests failed: GET \/api\/users\./);
    expect(result.error.details.join('\n')).not.toContain('Failed to load resource');
  });

  // Playwright types characters outside the US keyboard with insertText: beforeinput and input, no keydown.
  for (const [text, letters] of [
    ['héllo', 5],
    ['日本語', 3],
  ] as const) {
    it(`counts every letter of ${JSON.stringify(text)} as a step (typed without a keydown)`, async () => {
      const req = InspectRenderInputSchema.parse({
        files: laggyFiles(),
        entry: 'SearchPage.tsx',
        steps: [
          { action: 'type', target: 'input[aria-label="Search"]', text, delayMs: 100 },
          { action: 'wait', ms: 600 },
        ],
      });
      const result = await recordRender(req);
      if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
      const analysis = await analyze({ summary: result.summary, traces: result.traces, files: req.files });
      expect(analysis.keystroke.unit).toBe('letter');
      expect(analysis.steps).toHaveLength(letters);
      expect(analysis.findings.map((f) => f.id)).toEqual(['unstable-prop:ResultsList:filters', 'state-in-effect:SearchBox:setCharCount']);
      expect(analysis.findings[0]!.stepsAffected).toBe(letters);
      // Seen in Chrome 158: for a letter typed with insertText (é), the effect's update can land in the
      // next letter's update instead of right after it, so rule 2 may count one letter fewer.
      expect(analysis.findings[1]!.stepsAffected).toBeGreaterThanOrEqual(letters - 1);
    });
  }

  it('gives a mousedown or keydown handler its own step, so the click or change update is no false effect update', async () => {
    const app = [
      `import { useEffect, useState } from 'react';`,
      `export default function Picker() {`,
      `  const [pressed, setPressed] = useState(0);`,
      `  const [clicked, setClicked] = useState(0);`,
      `  const [keys, setKeys] = useState(0);`,
      `  const [text, setText] = useState('');`,
      `  const [mirror, setMirror] = useState('');`,
      // A setter called synchronously in an effect, never at run time: rule 2's source check could fall back to it.
      `  useEffect(() => { if (text === 'never') setMirror(text); }, [text]);`,
      `  return (`,
      `    <>`,
      `      <button onMouseDown={() => setPressed((p) => p + 1)} onClick={() => setClicked((c) => c + 1)}>go</button>`,
      `      <input aria-label="Text" value={text} onKeyDown={() => setKeys((k) => k + 1)} onChange={(e) => setText(e.target.value)} />`,
      `      <p>{pressed} {clicked} {keys} {mirror}</p>`,
      `    </>`,
      `  );`,
      `}`,
    ].join('\n');
    const steps: Step[] = [
      { action: 'click', target: 'button' },
      { action: 'click', target: 'button' },
      { action: 'type', target: 'input[aria-label="Text"]', text: 'ab', delayMs: 50 },
    ];
    const req = input({ 'Picker.tsx': app }, 'Picker.tsx', steps);
    const result = await recordRender(req);
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    const analysis = await analyze({ summary: result.summary, traces: result.traces, files: req.files });
    // Two updates per click (mousedown, click) and per letter (keydown, change), each its own step.
    expect(analysis.steps.map((s) => s.commits.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(analysis.findings).toEqual([]);
  });

  it('reports state set in an effect when typing into a child first (the letters don\'t re-render the parent)', async () => {
    // Our own version of react.dev's TodoList: the input lives in a child with its own state.
    const app = [
      `import { useEffect, useState } from 'react';`,
      `function NewTodo({ onAdd }: { onAdd: (text: string) => void }) {`,
      `  const [text, setText] = useState('');`,
      `  return <><input aria-label="New" value={text} onChange={(e) => setText(e.target.value)} /><button onClick={() => onAdd(text)}>Add</button></>;`,
      `}`,
      `export default function TodoList() {`,
      `  const [todos, setTodos] = useState<string[]>([]);`,
      `  const [count, setCount] = useState(0);`,
      `  useEffect(() => {`,
      `    setCount(todos.length);`,
      `  }, [todos]);`,
      `  return <><NewTodo onAdd={(t) => setTodos([...todos, t])} /><p>{count} todos</p></>;`,
      `}`,
    ].join('\n');
    const steps: Step[] = [
      { action: 'type', target: 'input[aria-label="New"]', text: 'milk', delayMs: 50 },
      { action: 'click', target: 'text=Add' },
      { action: 'click', target: 'text=Add' },
    ];
    const req = input({ 'TodoList.tsx': app }, 'TodoList.tsx', steps);
    const result = await recordRender(req);
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    const analysis = await analyze({ summary: result.summary, traces: result.traces, files: req.files });
    expect(analysis.findings.map((f) => [f.id, f.stepsAffected, f.stepsConsidered, f.steps])).toEqual([['state-in-effect:TodoList:setCount', 2, 2, 6]]);
    expect(analysis.findings[0]!.texts.summary).toContain('an extra update every time TodoList re-rendered (2 of 6 steps');
  });
});
