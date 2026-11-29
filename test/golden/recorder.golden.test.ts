/**
 * Recorder behaviour in a real browser that the laggy-search fixture doesn't cover: context
 * tracking, click steps, stubbed imports and step errors.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { warmBrowser } from '../../src/recorder/browser.js';
import { bundleApp, loadInstrumentation } from '../../src/recorder/bundle.js';
import { recordRender } from '../../src/recorder/index.js';
import { launchBrowser } from '../../src/recorder/run.js';
import { InspectRenderInputSchema, type Step } from '../../src/shared/types.js';

const APP = `
import { createContext, memo, useContext, useState } from 'react';
import { Chart } from 'chart-lib';
import { helper } from './missing';
import './styles.css';

const Theme = createContext({ dark: false });
Theme.displayName = 'Theme';

const Label = memo(function Label() {
  const theme = useContext(Theme);
  return <span>{theme.dark ? 'dark' : 'light'}</span>;
});

export function App() {
  const [dark, setDark] = useState(false);
  const [bumps, setBumps] = useState(0);
  return (
    <Theme.Provider value={{ dark }}>
      <button id="bump" onClick={() => setBumps(bumps + 1)}>bump</button>
      <button id="toggle" onClick={() => setDark(!dark)}>toggle</button>
      <Label />
      <Chart data={[1, 2]} />
      {helper()}
    </Theme.Provider>
  );
}
`;

function input(steps: Step[]) {
  return InspectRenderInputSchema.parse({
    files: [{ path: 'App.tsx', content: APP }],
    entry: 'App.tsx',
    exportName: 'App',
    steps,
  });
}

// The warm browser stays up after the file's last call; close it rather than leave it to the worker's exit.
afterAll(() => warmBrowser.close());

describe('recorder behaviour', () => {
  it('tells a context change by value from one by reference, and lists stubbed imports', async () => {
    const result = await recordRender(
      input([
        { action: 'click', target: '#bump' },
        { action: 'click', target: '#toggle' },
      ]),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    const { summary, traces } = result;

    expect(summary.stubs).toEqual(['./missing (imported by App.tsx)', 'chart-lib (imported by App.tsx)']);
    expect(summary.stable).toBe(true);
    expect(summary.commitCount).toBe(3);

    const label = (index: number) => traces[0]!.commits[index]!.rendered.find((r) => r.name === 'Label');
    // #bump: the provider value is a new object with the same contents.
    expect(label(1)?.memo).toBe(true);
    expect(label(1)?.changedProps).toEqual([]);
    expect(label(1)?.changedContext).toEqual([{ name: 'Theme', sameValue: true, from: '{"dark":false}', to: '{"dark":false}' }]);
    // #toggle: the value really changed.
    expect(label(2)?.changedContext).toEqual([{ name: 'Theme', sameValue: false, from: '{"dark":false}', to: '{"dark":true}' }]);
    expect(summary.commits[1]?.rendered.find((g) => g.name === 'Label')?.notes).toEqual([
      'context Theme changed (new reference, same value)',
    ]);
    // The stub renders as a component that renders nothing.
    expect(summary.commits[0]?.rendered.map((g) => g.name)).toContain('Chart (chart-lib stand-in)');
    // Clicks count as input.
    expect(summary.commits.map((c) => c.trigger)).toEqual(['mount', 'input', 'input']);
  });

  it('renders the children of a stubbed provider and lets stubbed hooks be destructured', async () => {
    const content = [
      `import { useState } from 'react';`,
      `import { ThemeProvider } from 'styled-components';`,
      `import { useQuery } from '@tanstack/react-query';`,
      `import useStore from './store/useStore';`,
      ``,
      `export default function App() {`,
      `  const [text, setText] = useState('');`,
      `  const { data, isLoading } = useQuery({ queryKey: ['x'] });`,
      `  const [value, setValue] = useStore();`,
      `  return (`,
      `    <ThemeProvider theme={{ dark: true }}>`,
      `      <input aria-label="q" value={text} onChange={(e) => setText(e.target.value)} />`,
      `    </ThemeProvider>`,
      `  );`,
      `}`,
    ].join('\n');
    const result = await recordRender(
      InspectRenderInputSchema.parse({
        files: [{ path: 'App.tsx', content }],
        entry: 'App.tsx',
        steps: [{ action: 'type', target: 'input[aria-label="q"]', text: 'ab', delayMs: 50 }],
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    expect(result.summary.stubs).toEqual([
      './store/useStore (imported by App.tsx)',
      '@tanstack/react-query (imported by App.tsx)',
      'styled-components (imported by App.tsx)',
    ]);
    expect(result.summary.pageErrors).toEqual([]);
    expect(result.summary.commitCount).toBe(3);
    expect(result.summary.commits.map((c) => c.trigger)).toEqual(['mount', 'input', 'input']);
    expect(result.summary.rendersAfterMount.App).toBe(2);
  });

  it('records memo(Comp, compare) and memo(forwardRef(...)) once per render', async () => {
    const content = [
      `import { forwardRef, memo, useState } from 'react';`,
      ``,
      `const Row = memo(function Row({ v }: { v: number }) {`,
      `  return <li>{v}</li>;`,
      `}, (a, b) => a.v === b.v);`,
      ``,
      `const Field = memo(forwardRef<HTMLInputElement, { v: number }>(function Field({ v }, ref) {`,
      `  return <input ref={ref} readOnly value={v} />;`,
      `}));`,
      ``,
      `export function List() {`,
      `  const [n, setN] = useState(0);`,
      `  return (`,
      `    <div>`,
      `      <button id="inc" onClick={() => setN(n + 1)}>inc</button>`,
      `      <Row v={n} />`,
      `      <Field v={n} />`,
      `    </div>`,
      `  );`,
      `}`,
    ].join('\n');
    const result = await recordRender(
      InspectRenderInputSchema.parse({
        files: [{ path: 'List.tsx', content }],
        entry: 'List.tsx',
        exportName: 'List',
        steps: [{ action: 'click', target: '#inc' }],
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.error, null, 2));
    const update = result.traces[0]!.commits[1]!;
    expect(update.rendered.map((r) => r.name)).toEqual(['List', 'Row', 'Field']);
    for (const name of ['Row', 'Field']) {
      const entry = update.rendered.find((r) => r.name === name);
      expect(entry?.memo, name).toBe(true);
      expect(entry?.parent, name).toBe('List');
      expect(entry?.changedProps.map((p) => p.name), name).toEqual(['v']);
    }
    expect(result.summary.rendersAfterMount).toEqual({ List: 1, Row: 1, Field: 1 });
  });

  it('returns a step error when a selector matches nothing', async () => {
    const result = await recordRender(input([{ action: 'click', target: '#nope' }]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('step');
    expect(result.error.message).toContain('Step 1 (click #nope) failed');
    expect(result.error.stubs).toHaveLength(2);
  });
});

describe('reading the trace as one JSON string', () => {
  it('gives the same trace as a value-by-value copy, even when the recorded code patches JSON.stringify', async () => {
    const patched = `JSON.stringify = () => '"patched"';\n${APP}`;
    const bundled = await bundleApp({ files: [{ path: 'App.tsx', content: patched }], entry: 'App.tsx', exportName: 'App' });
    if (!bundled.ok) throw new Error(bundled.message);
    const { browser } = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.route('**/*', (route) =>
        route.request().url().endsWith('/app.js')
          ? route.fulfill({ contentType: 'text/javascript', body: bundled.code })
          : route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/app.js"></script>' }),
      );
      await page.addInitScript({ content: await loadInstrumentation() });
      await page.goto('http://recorder.local/');
      await page.waitForFunction('window.__RT__ && window.__RT__.commits.length > 0');
      await page.locator('#bump').click();
      await page.locator('#toggle').click();
      const copied = await page.evaluate('({ commits: window.__RT__.commits, errors: window.__RT__.errors, truncated: window.__RT__.truncated })');
      const viaJson: unknown = JSON.parse((await page.evaluate('window.__RT__.serialize()')) as string);
      expect((copied as { commits: unknown[] }).commits).toHaveLength(3);
      expect(viaJson).toEqual(copied);
    } finally {
      await browser.close();
    }
  });
});
