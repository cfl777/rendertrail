import { describe, expect, it } from 'vitest';
import { laggyFiles } from '../../test/helpers/laggy.js';
import {
  canHoist,
  componentAliases,
  confirmStateInEffect,
  dependenciesOf,
  findFunctions,
  findJsxProp,
  inComponentBody,
  listHooks,
  loadTypeScript,
  parseFiles,
  reachableFrom,
  setterCallsIn,
} from './source.js';

await loadTypeScript();

const parse = (files: Record<string, string>) => parseFiles(Object.entries(files).map(([path, content]) => ({ path, content })));

describe('listHooks', () => {
  it('lists the hooks in call order, expanding custom hooks from the files', () => {
    const files = reachableFrom(parseFiles(laggyFiles()), 'SearchPage.tsx');
    const found = findFunctions(files, 'SearchPage')[0]!;
    const hooks = listHooks(files, found.file, found.fn);
    expect(hooks.map((h) => [h.name, h.index, h.owner.name, h.setter])).toEqual([
      ['useState', 0, 'SearchPage', 'setQuery'],
      ['useState', 1, 'useDebounce', 'setDebounced'],
      ['useEffect', 2, 'useDebounce', null],
      ['useMemo', 3, 'useResults', null],
      ['useState', 4, 'SearchPage', null],
    ]);
  });

  it('skips useContext and marks indexes unknown after a hook it cannot see', () => {
    const files = parse({
      'A.tsx': [
        "import { useContext, useState } from 'react';",
        "import { useLib } from 'lib';",
        'export function A() {',
        '  const theme = useContext(Theme);',
        '  const [a, setA] = useState(0);',
        '  useLib();',
        '  const [b, setB] = useState(0);',
        '  return null;',
        '}',
      ].join('\n'),
    });
    const found = findFunctions(files, 'A')[0]!;
    expect(listHooks(files, found.file, found.fn).map((h) => [h.setter, h.index])).toEqual([
      ['setA', 0],
      ['setB', null],
    ]);
  });
});

describe('confirmStateInEffect', () => {
  const files = reachableFrom(parseFiles(laggyFiles()), 'SearchPage.tsx');

  it('confirms SearchBox: setCharCount is called synchronously in useEffect', () => {
    const found = confirmStateInEffect(files, 'SearchBox', 0);
    expect(found).toMatchObject({ state: 'charCount', setter: 'setCharCount', owner: 'SearchBox', effect: 'useEffect', matchedByIndex: true });
    expect(found?.file.path).toBe('SearchBox.tsx');
  });

  it('does not flag useDebounce: its setter runs inside setTimeout', () => {
    expect(confirmStateInEffect(files, 'SearchPage', 1)).toBeNull();
  });

  it('does not flag setters inside .then, handlers or timers, and flags a direct call in a block body', () => {
    const src = parse({
      'B.tsx': [
        "import { useEffect, useLayoutEffect, useState } from 'react';",
        'export function B({ v }: { v: number }) {',
        '  const [a, setA] = useState(0);',
        '  const [b, setB] = useState(0);',
        '  const [c, setC] = useState(0);',
        '  const [d, setD] = useState(0);',
        '  useEffect(() => { fetchIt().then((x) => setA(x)); }, []);',
        "  useEffect(() => { const h = () => setB(1); window.addEventListener('resize', h); }, []);",
        '  useEffect(() => { requestAnimationFrame(() => setC(2)); }, []);',
        '  useLayoutEffect(() => { if (v > 0) { setD(v * 2); } }, [v]);',
        '  return null;',
        '}',
      ].join('\n'),
    });
    expect(confirmStateInEffect(src, 'B', 0)).toBeNull();
    expect(confirmStateInEffect(src, 'B', 1)).toBeNull();
    expect(confirmStateInEffect(src, 'B', 2)).toBeNull();
    expect(confirmStateInEffect(src, 'B', 3)).toMatchObject({ setter: 'setD', effect: 'useLayoutEffect' });
  });

  it('falls back to the only synchronous setter when the hook index is ambiguous', () => {
    const src = parse({
      'C.tsx': [
        "import { useEffect, useState } from 'react';",
        "import { useLib } from 'lib';",
        'export function C({ v }: { v: string }) {',
        '  useLib();',
        '  const [n, setN] = useState(0);',
        '  const [m, setM] = useState(0);',
        '  useEffect(() => setN(v.length), [v]);',
        '  return <button onClick={() => setM(1)}>{n + m}</button>;',
        '}',
      ].join('\n'),
    });
    expect(confirmStateInEffect(src, 'C', 7)).toMatchObject({ setter: 'setN', matchedByIndex: false });
  });

  it('follows the state into a custom hook defined in the files', () => {
    const src = parse({
      'hooks.ts': [
        "import { useEffect, useState } from 'react';",
        'export function useLength(v: string) {',
        '  const [len, setLen] = useState(0);',
        '  useEffect(() => { setLen(v.length); }, [v]);',
        '  return len;',
        '}',
      ].join('\n'),
      'D.tsx': [
        "import { useState } from 'react';",
        "import { useLength } from './hooks';",
        "export function D() { const [v] = useState(''); const len = useLength(v); return <p>{len}</p>; }",
      ].join('\n'),
    });
    expect(confirmStateInEffect(src, 'D', 1)).toMatchObject({ setter: 'setLen', owner: 'useLength', state: 'len' });
  });
});

describe('custom hooks and reducers', () => {
  it('finds a setter a custom hook returns under a new name (array and object returns)', () => {
    const src = parse({
      'hooks.ts': [
        "import { useState } from 'react';",
        'export function useToggle() { const [v, setV] = useState(false); return [v, setV] as const; }',
        'export function useFlag() { const [flag, setFlag] = useState(false); return { flag, set: setFlag }; }',
      ].join('\n'),
      'T.tsx': [
        "import { useEffect } from 'react';",
        "import { useFlag, useToggle } from './hooks';",
        'export function T({ x }: { x: boolean }) {',
        '  const [on, setOn] = useToggle();',
        '  const { set: mark } = useFlag();',
        '  useEffect(() => { setOn(x); }, [x]);',
        '  useEffect(() => { mark(x); }, [x]);',
        '  return null;',
        '}',
      ].join('\n'),
    });
    const toggle = confirmStateInEffect(src, 'T', 0);
    expect(toggle).toMatchObject({ setter: 'setV', owner: 'useToggle', hook: 'useState', matchedByIndex: true });
    expect(toggle?.call.getText()).toBe('setOn(x)');
    expect(toggle?.file.path).toBe('T.tsx');
    expect(confirmStateInEffect(src, 'T', 1)?.call.getText()).toBe('mark(x)');
  });

  it('reports the hook kind, so a reducer dispatch is told apart from a setter', () => {
    const src = parse({
      'R.tsx': [
        "import { useEffect, useReducer } from 'react';",
        'export function R({ v }: { v: number }) {',
        '  const [s, dispatch] = useReducer(reducer, 0);',
        "  useEffect(() => { dispatch({ type: 'set', v }); }, [v]);",
        '  return null;',
        '}',
      ].join('\n'),
    });
    expect(confirmStateInEffect(src, 'R', 0)).toMatchObject({ hook: 'useReducer', setter: 'dispatch', state: 's' });
  });
});

describe('componentAliases', () => {
  it('knows a memo component by its variable and by the names it is imported under', () => {
    const src = parse({
      'List.tsx': [
        "import { memo } from 'react';",
        'export const ResultsList = memo(function List({ filters }: { filters: object }) { return <ul />; });',
      ].join('\n'),
      'Row.tsx': ["import { memo } from 'react';", 'export default memo(function Row({ style }: { style: object }) { return <li />; });'].join('\n'),
      'App.tsx': [
        "import { ResultsList as Results } from './List';",
        "import Item from './Row';",
        'export function App() { return <div><Results filters={{ a: 1 }} /><Item style={{ b: 2 }} /></div>; }',
      ].join('\n'),
    });
    expect([...componentAliases(src, 'List')].sort()).toEqual(['List', 'Results', 'ResultsList']);
    expect([...componentAliases(src, 'Row')].sort()).toEqual(['Item', 'Row']);
    expect(findJsxProp(src, 'List', 'filters').map((m) => [m.file.path, m.line, m.valueKind])).toEqual([['App.tsx', 3, 'inline-object']]);
    expect(findJsxProp(src, 'Row', 'style').map((m) => [m.file.path, m.line, m.valueKind])).toEqual([['App.tsx', 3, 'inline-object']]);
  });
});

describe('findJsxProp', () => {
  it('finds the attribute line in the component that creates the element, not the fiber parent', () => {
    const files = reachableFrom(parseFiles(laggyFiles()), 'SearchPage.tsx');
    const [match, ...rest] = findJsxProp(files, 'ResultsList', 'filters');
    expect(rest).toEqual([]);
    expect(match).toMatchObject({ line: 19, valueKind: 'inline-object', snippet: "filters={{ sort: 'recent', tags }}" });
    expect(match?.file.path).toBe('SearchPage.tsx');
    expect(match?.enclosing).toEqual(['SearchPage']);
    expect(dependenciesOf(match!.valueExpression!)).toEqual(['tags']);
  });

  it('classifies local, memoized and passed-through values', () => {
    const files = parse({
      'E.tsx': [
        "import { useCallback, useMemo } from 'react';",
        'export function E({ onPick, items }: Props) {',
        "  const style = { color: 'red' };",
        '  const handle = () => onPick(1);',
        '  const memoed = useMemo(() => ({ a: 1 }), []);',
        '  const cb = useCallback(() => onPick(2), [onPick]);',
        '  function named() { return 1; }',
        '  return (',
        '    <Row style={style} onA={handle} m={memoed} onB={cb} onC={named} onD={onPick} onE={() => onPick(3)} items={items.filter(Boolean)} />',
        '  );',
        '}',
      ].join('\n'),
    });
    const kind = (prop: string) => findJsxProp(files, 'Row', prop)[0]?.valueKind;
    expect(kind('style')).toBe('local-object');
    expect(kind('onA')).toBe('local-function');
    expect(kind('m')).toBe('memoized');
    expect(kind('onB')).toBe('memoized');
    expect(kind('onC')).toBe('local-function');
    expect(kind('onD')).toBe('prop');
    expect(kind('onE')).toBe('inline-function');
    expect(kind('items')).toBe('other');
    expect(findJsxProp(files, 'Row', 'onD')[0]?.fromProp).toEqual({ component: 'E', prop: 'onPick' });
  });

  it('treats a local value made by a plain call or new as created there, but not a hook result or an alias', () => {
    const files = parse({
      'F.tsx': [
        'export function F({ todos, tab, cfg }: Props) {',
        '  const visible = filterTodos(todos, tab);',
        '  const sorted = todos.filter(Boolean);',
        '  const when = new Date(0);',
        '  const data = useQuery(key);',
        '  const alias = cfg.options;',
        '  return <Row a={visible} b={sorted} c={when} d={data} e={alias} />;',
        '}',
      ].join('\n'),
    });
    const kind = (prop: string) => findJsxProp(files, 'Row', prop)[0]?.valueKind;
    expect(kind('a')).toBe('local-value');
    expect(kind('b')).toBe('local-value');
    expect(kind('c')).toBe('local-value');
    expect(kind('d')).toBe('other');
    expect(kind('e')).toBe('other');
  });

  it('keeps only files the entry imports', () => {
    const files = reachableFrom(parseFiles(laggyFiles()), 'SearchPage.fixed.tsx');
    expect(files.map((f) => f.path).sort()).toEqual([
      'ResultRow.tsx',
      'ResultsList.tsx',
      'SearchBox.tsx',
      'SearchPage.fixed.tsx',
      'data.ts',
      'hooks.ts',
      'ui.tsx',
    ]);
  });
});

describe('canHoist, inComponentBody, dependenciesOf and setterCallsIn (scope)', () => {
  const files = parse({
    'S.tsx': [
      "import { useState } from 'react';",
      "const LIMIT = 3;",
      'export function S({ size }: { size: number }) {',
      '  const [theme, setTheme] = useState("light");',
      '  const [n, setN] = useState(0);',
      '  function helper() { return 1; }',
      '  const renderRow = (item: { color: string }) => <Row box={{ t: theme }} />;',
      '  function onMore() { setN((prev) => prev + 1); }',
      '  function onSet() { setN(LIMIT); }',
      '  function onTwo() { helper(); }',
      '  return (',
      '    <ul>',
      '      {items.map((item) => <Row key={item.id} style={{ color: item.color }} />)}',
      "      <Row cols={['a', 'b']} limit={{ max: LIMIT }} sized={{ size }} f={{ h: helper }} cb={onMore} cb2={onSet} cb3={onTwo} />",
      '      {renderRow({ color: "x" })}',
      '    </ul>',
      '  );',
      '}',
    ].join('\n'),
  });
  const value = (prop: string) => findJsxProp(files, 'Row', prop)[0]!.valueExpression!;
  const decl = (prop: string) => findJsxProp(files, 'Row', prop)[0]!.declaration!;

  it('hoists only values that read nothing declared in a function around them', () => {
    expect(canHoist(value('cols'))).toBe(true);
    expect(canHoist(value('limit'))).toBe(true); // a module constant is fine
    expect(canHoist(value('style'))).toBe(false); // the .map callback's item
    expect(canHoist(value('box'))).toBe(false); // state read inside a named render helper
    expect(canHoist(value('sized'))).toBe(false); // a prop
    expect(canHoist(value('f'))).toBe(false); // a local function
  });

  it("doesn't hoist a value made by new or a call (shared Map, time frozen at load)", () => {
    const made = parse({
      'M.tsx': [
        'export function M() {',
        '  const cache = new Map();',
        '  const now = new Date();',
        "  const ids = ['a', 'b'].map((x) => x);",
        '  return <Row a={cache} b={now} c={ids} d={{ at: Date.now() }} e={{ fixed: 1 }} />;',
        '}',
      ].join('\n'),
    });
    const v = (prop: string) => findJsxProp(made, 'Row', prop)[0]!.valueExpression!;
    expect(canHoist(v('a'))).toBe(false);
    expect(canHoist(v('b'))).toBe(false);
    expect(canHoist(v('c'))).toBe(false);
    expect(canHoist(v('d'))).toBe(false);
    expect(canHoist(v('e'))).toBe(true);
  });

  it('offers hook code only in a component or custom hook body', () => {
    expect(inComponentBody(value('cols'))).toBe(true);
    expect(inComponentBody(value('style'))).toBe(false);
    expect(inComponentBody(value('box'))).toBe(false);
  });

  it('counts local functions as dependencies, setters not', () => {
    expect(dependenciesOf(value('f'))).toEqual(['helper']);
    expect(dependenciesOf(decl('cb3'))).toEqual(['helper']);
    expect(dependenciesOf(decl('cb'))).toEqual([]);
  });

  it('tells an updater call from a plain one', () => {
    expect(setterCallsIn(decl('cb'))).toEqual([{ setter: 'setN', updaterOnly: true }]);
    expect(setterCallsIn(decl('cb2'))).toEqual([{ setter: 'setN', updaterOnly: false }]);
    expect(setterCallsIn(decl('cb3'))).toEqual([]);
  });
});
