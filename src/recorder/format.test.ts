import { describe, expect, it } from 'vitest';
import { describeSteps, formatError, isPackageSpec } from './format.js';
import { noBrowserError } from './run.js';

const steps = [
  { action: 'type' as const, target: 'input', text: 'hi', delayMs: 100 },
  { action: 'wait' as const, ms: 600 },
];

describe('format', () => {
  it('describes steps', () => {
    expect(describeSteps(steps)).toBe('type "hi" into input (100 ms between letters); wait 600 ms');
  });

  it('explains errors and lists stubs', () => {
    const text = formatError({ kind: 'step', message: 'Step 1 failed.', details: ['Uncaught: boom'], stubs: [] });
    expect(text).toContain("Couldn't record the component: Step 1 failed.");
    expect(text).toContain('Stubbed imports: none.');
  });

  it('tells npm packages (not available) from files that were not sent, and points at a package stand-in as the likely cause', () => {
    const text = formatError({
      kind: 'mount',
      message: 'Nothing rendered: the code threw an error before the component could mount.',
      details: ['Uncaught: useCartStore is not a function'],
      stubs: ['./types (imported by Cart.tsx)', '@/lib/api (imported by Cart.tsx)', 'zustand (imported by store.ts, other.ts)'],
    });
    const lines = text.split('\n');
    expect(lines).toContain('  Uncaught: useCartStore is not a function');
    expect(text).toContain('Likely cause: a stand-in for an npm package.');
    expect(text).toContain('Packages replaced here: zustand.');
    expect(text).toMatch(/npm packages, replaced with stand-ins because the recorder has only react and react-dom[^\n]*:\n {4}- zustand \(imported by store\.ts, other\.ts\)/);
    expect(text).toMatch(/files that weren't sent, replaced with stand-ins \(send them if they matter\):\n {4}- \.\/types \(imported by Cart\.tsx\)\n {4}- @\/lib\/api/);
  });

  it('suggests a wrapper with the provider when the component throws for a missing provider', () => {
    const text = formatError({
      kind: 'mount',
      message: 'The component threw an error while mounting.',
      details: ['Uncaught: useTheme must be used within a ThemeProvider'],
      stubs: [],
    });
    expect(text).toContain('Send a small wrapper component that renders the provider around it, and use the wrapper as the entry.');
    expect(text).not.toContain('Likely cause');
  });

  it("doesn't blame a package stand-in for an error that isn't one (a missing provider, or the component's own throw)", () => {
    const provider = formatError({
      kind: 'mount',
      message: 'The component threw an error while mounting.',
      details: ['Uncaught: Store is missing the provider'],
      stubs: ['zustand (imported by lib/store.ts)'],
    });
    expect(provider).not.toContain('Likely cause');
    expect(provider).toContain('seems to need a provider from the app');
    const own = formatError({ kind: 'mount', message: 'm', details: ['Uncaught: Invalid price'], stubs: ['zustand (imported by a.ts)'] });
    expect(own).not.toContain('Likely cause');
  });

  it("doesn't read a canvas getContext error as a missing provider", () => {
    const text = formatError({
      kind: 'mount',
      message: 'm',
      details: ["Uncaught: Cannot read properties of null (reading 'getContext')"],
      stubs: ['chart.js (imported by Chart.tsx)'],
    });
    expect(text).not.toContain('provider');
    expect(text).toContain('Likely cause: a stand-in for an npm package.');
  });

  it('treats a bare import from a baseUrl folder as a missing file, and scoped or plain names as packages', () => {
    expect(isPackageSpec('components/Button')).toBe(false);
    expect(isPackageSpec('lib/api')).toBe(false);
    expect(isPackageSpec('@/lib/api')).toBe(false);
    expect(isPackageSpec('./x')).toBe(false);
    expect(isPackageSpec('zustand')).toBe(true);
    expect(isPackageSpec('zustand/react/shallow')).toBe(true);
    expect(isPackageSpec('@tanstack/react-table')).toBe(true);
    expect(isPackageSpec('next/link')).toBe(true);
    const text = formatError({ kind: 'mount', message: 'm', details: [], stubs: ['components/Button (imported by App.tsx)'] });
    expect(text).toMatch(/files that weren't sent[^\n]*:\n {4}- components\/Button/);
  });

  it("gives no hint for an error that isn't about mounting or a step", () => {
    const text = formatError({ kind: 'bundle', message: "The files couldn't be bundled.", details: ['Uncaught: x'], stubs: ['zustand (imported by a.ts)'] });
    expect(text).not.toContain('Likely cause');
  });

  it('tells someone without Chrome the one command that installs the matching Chromium', () => {
    const err = noBrowserError('Chromium distribution "chrome" is not found', "Executable doesn't exist");
    const text = formatError({ kind: err.kind, message: err.message, details: err.details, stubs: [] });
    expect(text).toContain("Couldn't record the component: No browser to record in.");
    expect(text).toMatch(/running this in a terminal: npx playwright-core@\d+\.\d+\.\d+ install chromium/);
    expect(text).toContain('https://www.google.com/chrome/');
    expect(text).not.toContain('Fix the input');
  });
});
