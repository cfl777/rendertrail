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

  it('still bundles a named import from a CSS module', async () => {
    const html = await mount(
      { 'Card.tsx': `import { card } from './Card.module.css';\nexport default function Card() { return <i className={card ?? 'none'} />; }` },
      'Card.tsx',
    );
    expect(html).toMatch(/^<i class="(card|none)"><\/i>$/);
  });
});
