import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundleApp, findAliased, findFile, loadInstrumentation, namedImportsOf, normalizePath } from './bundle.js';

describe('normalizePath / findFile', () => {
  it('normalizes separators and leading ./ or /', () => {
    expect(normalizePath('./src\\a/../b.tsx')).toBe('src/b.tsx');
    expect(normalizePath('/x.ts')).toBe('x.ts');
  });

  it('finds files by extension and folder index', () => {
    const files = new Map([
      ['a.tsx', ''],
      ['lib/index.ts', ''],
    ]);
    expect(findFile(files, 'a')).toBe('a.tsx');
    expect(findFile(files, './lib')).toBe('lib/index.ts');
    expect(findFile(files, 'nope')).toBeUndefined();
  });
});

describe('findFile with .js imports and findAliased', () => {
  const files = new Map([
    ['src/components/Button.tsx', ''],
    ['lib/util.ts', ''],
    ['hooks.ts', ''],
  ]);

  it('maps .js, .jsx and .mjs imports to the .ts/.tsx source', () => {
    expect(findFile(files, 'lib/util.js')).toBe('lib/util.ts');
    expect(findFile(files, 'src/components/Button.jsx')).toBe('src/components/Button.tsx');
    expect(findFile(files, 'hooks.mjs')).toBe('hooks.ts');
  });

  it('resolves @/ and ~/ aliases with and without a src/ prefix', () => {
    expect(findAliased(files, '@/components/Button')).toBe('src/components/Button.tsx');
    expect(findAliased(files, '~/src/components/Button')).toBe('src/components/Button.tsx');
    expect(findAliased(files, '@/lib/util')).toBe('lib/util.ts');
    expect(findAliased(files, '@/src/lib/util')).toBe('lib/util.ts');
    expect(findAliased(files, '@/nope')).toBeUndefined();
    expect(findAliased(files, '@scope/pkg')).toBeUndefined();
  });

  it('bundles an aliased import instead of stubbing it', async () => {
    const result = await bundleApp({
      files: [
        { path: 'src/App.tsx', content: `import { label } from '@/text.js';
export default function App() { return <p>{label}</p>; }` },
        { path: 'src/text.ts', content: `export const label = 'hi';` },
      ],
      entry: 'src/App.tsx',
      exportName: 'default',
    });
    expect(result.ok && result.stubs).toEqual([]);
  });
});

describe('namedImportsOf', () => {
  it('collects named imports and re-exports of one module', () => {
    const sources = [
      `import Thing, { useA, type B, c as d } from 'lib';\nimport { other } from 'other';`,
      `export { useE } from "lib";\nimport * as ns from 'lib';`,
    ];
    expect(namedImportsOf('lib', sources)).toEqual(['B', 'c', 'useA', 'useE']);
  });
});

describe('bundleApp', () => {
  it('bundles in-memory files, stubs unknown imports and ignores CSS', async () => {
    const result = await bundleApp({
      files: [
        {
          path: 'App.tsx',
          content: [
            `import { Button } from '@ui/kit';`,
            `import './app.css';`,
            `import { label } from './text';`,
            `export default function App() { return <Button>{label}</Button>; }`,
          ].join('\n'),
        },
        { path: 'text.ts', content: `export const label = 'hi';` },
      ],
      entry: 'App.tsx',
      exportName: 'default',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stubs).toEqual(['@ui/kit (imported by App.tsx)']);
    expect(result.code).toContain('createRoot');
    expect(result.code).toContain('function App(');
    expect(result.code).not.toContain('app.css');
  });

  it('reports a missing entry file', async () => {
    const result = await bundleApp({ files: [{ path: 'a.tsx', content: '' }], entry: 'b.tsx', exportName: 'default' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('"b.tsx"');
  });

  it('reports syntax errors with file and line', async () => {
    const result = await bundleApp({
      files: [{ path: 'Broken.tsx', content: `export default function Broken() {\n  return <div>;\n}` }],
      entry: 'Broken.tsx',
      exportName: 'default',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.details[0]).toMatch(/^Broken\.tsx:\d+:\d+: /);
  });

  it('reports a missing named export', async () => {
    const result = await bundleApp({
      files: [{ path: 'A.tsx', content: `export function A() { return null; }` }],
      entry: 'A.tsx',
      exportName: 'B',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe('The entry file A.tsx has no export named "B".');
    expect(result.details).toEqual(['Its exports: "A".', 'Pass one of them as exportName, or export the component to mount.']);
  });

  it('says a component is declared but not exported, and that a self-mounting entry needs an export', async () => {
    const source = [
      `import { createRoot } from 'react-dom/client';`,
      `function App() { return <p>hi</p>; }`,
      `createRoot(document.getElementById('root')!).render(<App />);`,
    ].join('\n');
    const named = await bundleApp({ files: [{ path: 'src/main.tsx', content: source }], entry: 'src/main.tsx', exportName: 'App' });
    expect(named.ok).toBe(false);
    if (named.ok) return;
    expect(named.message).toBe('The entry file src/main.tsx has no export named "App".');
    expect(named.details[0]).toBe('Its exports: none.');
    expect(named.details[1]).toContain('App is declared in src/main.tsx but not exported');
    expect(named.details[2]).toContain('mounts a component itself with createRoot');
    const byDefault = await bundleApp({ files: [{ path: 'src/main.tsx', content: source }], entry: 'src/main.tsx', exportName: 'default' });
    expect(byDefault.ok).toBe(false);
    if (byDefault.ok) return;
    expect(byDefault.message).toBe('The entry file src/main.tsx has no default export.');
    // Not esbuild's message about the recorder's own entry file.
    expect(byDefault.details.join(' ')).not.toContain('__entry__');
  });

  it("skips a file's own createRoot call and says so", async () => {
    const result = await bundleApp({
      files: [
        {
          path: 'main.tsx',
          content: [
            `import ReactDOM from 'react-dom/client';`,
            `export default function App() { return <p>hi</p>; }`,
            `ReactDOM.createRoot(document.getElementById('root')!).render(<App />);`,
          ].join('\n'),
        },
      ],
      entry: 'main.tsx',
      exportName: 'default',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stubs).toEqual(["react-dom/client (imported by main.tsx): its createRoot call while the files load does nothing; the entry's export is mounted instead"]);
    expect(result.code).toContain('unmount() {');
  });

  it('has no note when a component only creates a root of its own (indented, inside a function)', async () => {
    const result = await bundleApp({
      files: [
        {
          path: 'App.tsx',
          content: [
            `import { createRoot } from 'react-dom/client';`,
            `export default function App() {`,
            `  const open = () => createRoot(document.body.appendChild(document.createElement('div'))).render(<b />);`,
            `  return <button onClick={open} />;`,
            `}`,
          ].join('\n'),
        },
      ],
      entry: 'App.tsx',
      exportName: 'default',
    });
    expect(result.ok && result.stubs).toEqual([]);
  });

  it('resolves a bare import of a sent file (tsconfig baseUrl), with or without src/', async () => {
    const result = await bundleApp({
      files: [
        { path: 'src/App.tsx', content: `import { Button } from 'components/Button';\nimport { two } from 'lib/math';\nexport default function App() { return <Button n={two} />; }` },
        { path: 'src/components/Button.tsx', content: `export function Button(p: { n: number }) { return <i>{p.n}</i>; }` },
        { path: 'lib/math.ts', content: `export const two = 2;` },
      ],
      entry: 'src/App.tsx',
      exportName: 'default',
    });
    expect(result.ok && result.stubs).toEqual([]);
  });

  it("names files, not the recorder's internal namespaces, in esbuild errors", async () => {
    const result = await bundleApp({
      files: [
        { path: 'App.jsx', content: `import { nope } from './B';\nexport default function App() { return <i>{nope}</i>; }` },
        { path: 'B.jsx', content: `export const yes = 1;` },
      ],
      entry: 'App.jsx',
      exportName: 'default',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.details.join('\n')).toContain('No matching export in "B.jsx" for import "nope"');
    expect(result.details.join('\n')).not.toMatch(/rt-(file|stub|empty|css-module|asset|react-dom-client):/);
  });

  it('imports images as a placeholder name and CSS modules as class names, without listing them as stubs', async () => {
    const result = await bundleApp({
      files: [
        {
          path: 'Card.tsx',
          content: [
            `import logo from './logo.svg';`,
            `import photo from '../assets/photo.png?w=200';`,
            `import styles from './Card.module.css';`,
            `export default function Card() { return <img src={logo + photo} className={styles.card} />; }`,
          ].join('\n'),
        },
      ],
      entry: 'Card.tsx',
      exportName: 'default',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stubs).toEqual([]);
    expect(result.code).toContain('"logo.svg"');
    expect(result.code).toContain('"photo.png"');
    expect(result.code).toMatch(/new Proxy\(\{\}, \{/);
  });

  it('lists a package imported by several files once, with every importer', async () => {
    const result = await bundleApp({
      files: [
        { path: 'App.tsx', content: `import { cn } from 'cn';\nimport { B } from './B';\nexport default function App() { return <B className={cn('a')} />; }` },
        { path: 'B.tsx', content: `import { cn } from 'cn';\nexport function B(p: { className?: string }) { return <i className={cn(p.className)} />; }` },
      ],
      entry: 'App.tsx',
      exportName: 'default',
    });
    expect(result.ok && result.stubs).toEqual(['cn (imported by App.tsx, B.tsx)']);
  });
});

describe('loadInstrumentation', () => {
  it("says what's missing when neither instrument.js nor its source exists, and tries again next time", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rt-instrument-'));
    try {
      await expect(loadInstrumentation(dir)).rejects.toThrow(/the page instrumentation is missing \(no .*instrument\.js\)\. Reinstall the package/);
      await writeFile(path.join(dir, 'instrument.js'), '/* built */');
      await expect(loadInstrumentation(dir)).resolves.toBe('/* built */');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
