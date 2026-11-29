/**
 * The bundle's stand-ins at work, in a jsdom window (no Chrome): the bundled script mounts the
 * entry and the stand-ins behave as bundle.ts says. (Not the jsdom test environment: esbuild
 * doesn't run there.)
 */
import { describe, expect, it } from 'vitest';
import { bundleApp } from './bundle.js';

interface Dom {
  window: { eval(code: string): void; close(): void; document: { getElementById(id: string): { innerHTML: string } | null } };
}
// jsdom ships no types; this is all the test uses.
const jsdomModule = 'jsdom';
const { JSDOM } = (await import(jsdomModule)) as { JSDOM: new (html: string, options: { runScripts: string }) => Dom };

async function mount(files: Record<string, string>, entry: string): Promise<string> {
  const bundled = await bundleApp({ files: Object.entries(files).map(([path, content]) => ({ path, content })), entry, exportName: 'default' });
  if (!bundled.ok) throw new Error(`${bundled.message}\n${bundled.details.join('\n')}`);
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { runScripts: 'outside-only' });
  try {
    dom.window.eval(bundled.code);
    await new Promise((resolve) => setTimeout(resolve, 50));
    return dom.window.document.getElementById('root')!.innerHTML;
  } finally {
    dom.window.close();
  }
}

describe('stand-ins in the bundle', () => {
  it('gives another stand-in for `new` (new QueryClient()), instead of throwing', async () => {
    const html = await mount(
      {
        'App.tsx': [
          `import { QueryClient, QueryClientProvider } from '@tanstack/react-query';`,
          `const client = new QueryClient({ defaultOptions: {} });`,
          `export default function App() {`,
          `  return <QueryClientProvider client={client}><p>{typeof client}</p></QueryClientProvider>;`,
          `}`,
        ].join('\n'),
      },
      'App.tsx',
    );
    expect(html).toBe('<p>function</p>');
  });

  it("skips a file's own createRoot, so the app is mounted once", async () => {
    const html = await mount(
      {
        'main.tsx': [
          `import ReactDOM from 'react-dom/client';`,
          `export default function App() { return <p>once</p>; }`,
          `ReactDOM.createRoot(document.getElementById('root')!).render(<p>twice</p>);`,
        ].join('\n'),
      },
      'main.tsx',
    );
    expect(html).toBe('<p>once</p>');
  });

  it('keeps class names from a CSS module and gives images a placeholder name', async () => {
    const html = await mount(
      {
        'Card.tsx': [
          `import styles from './Card.module.css';`,
          `import logo from './logo.svg';`,
          `export default function Card() { return <img className={styles.card} src={logo} />; }`,
        ].join('\n'),
      },
      'Card.tsx',
    );
    expect(html).toBe('<img class="card" src="logo.svg">');
  });

  it('gives a named import from a CSS module its class name', async () => {
    const html = await mount(
      { 'Card.tsx': `import { card } from './Card.module.css';\nexport default function Card() { return <i className={card} />; }` },
      'Card.tsx',
    );
    expect(html).toBe('<i class="card"></i>');
  });

  it('gives an SVG imported as a component (SVGR) a stand-in, beside its file name', async () => {
    const html = await mount(
      {
        'App.tsx': [
          `import logo, { ReactComponent as Logo } from './logo.svg';`,
          `export default function App() { return <p><Logo />{logo}</p>; }`,
        ].join('\n'),
      },
      'App.tsx',
    );
    expect(html).toBe('<p>logo.svg</p>');
  });

  it('lets a component mount its own root after the entry mounted (a popup), with the real createRoot', async () => {
    const html = await mount(
      {
        'App.tsx': [
          `import { useEffect, useRef } from 'react';`,
          `import { createRoot } from 'react-dom/client';`,
          `function Popup() { return <b>popup</b>; }`,
          `export default function App() {`,
          `  const ref = useRef<HTMLDivElement>(null);`,
          `  useEffect(() => { createRoot(ref.current!).render(<Popup />); }, []);`,
          `  return <div ref={ref} />;`,
          `}`,
        ].join('\n'),
      },
      'App.tsx',
    );
    expect(html).toBe('<div><b>popup</b></div>');
  });

  it('names a stand-in after what the code calls it, then its import, so names from two packages stay apart', async () => {
    const html = await mount(
      {
        'App.tsx': [
          `import Image from 'next/image';`,
          `import { Link } from 'react-router-dom';`,
          `import { Link as NextLink } from 'next-link-ish';`,
          `import { Select } from 'radix-ui';`,
          `import { useQuery } from '@tanstack/react-query';`,
          `const names = [Image, Link, NextLink, Select.Item, useQuery()].map((s) => s.displayName);`,
          `export default function App() { return <ul>{names.map((n) => <li key={n}>{n}</li>)}</ul>; }`,
        ].join('\n'),
      },
      'App.tsx',
    );
    expect([...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1])).toEqual([
      'Image (next/image stand-in)',
      'Link (react-router-dom stand-in)',
      'Link (next-link-ish stand-in)',
      'Select.Item (radix-ui stand-in)',
      'useQuery() (@tanstack/react-query stand-in)',
    ]);
  });
});
