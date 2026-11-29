/**
 * Recorder fixes found by the real-code check (docs/real-code-check.md), in a real browser: they
 * depend on how Chrome orders events, when effects run and what the page can load.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { analyze } from '../../src/analyzer/index.js';
import { warmBrowser } from '../../src/recorder/browser.js';
import { formatError } from '../../src/recorder/format.js';
import { recordRender } from '../../src/recorder/index.js';
import { InspectRenderInputSchema, type Step } from '../../src/shared/types.js';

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
    expect(result.summary.stubs).toEqual(["react-dom/client (imported by main.tsx): its createRoot does nothing here; the entry's export is mounted instead"]);
  });

  it('fails fast and points at the package stand-in when module code uses one (zustand)', async () => {
    const files = {
      'store.ts': `import { create } from 'zustand';\nexport const useCart = create(() => ({ items: [] as string[] }));`,
      'Cart.tsx': `import { useCart } from './store';\nexport default function Cart() { const items = useCart((s) => s.items); return <p>{items.length}</p>; }`,
    };
    const started = performance.now();
    const result = await recordRender(input(files, 'Cart.tsx', [{ action: 'wait', ms: 10 }]));
    expect(performance.now() - started).toBeLessThan(4_000);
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
});
