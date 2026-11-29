/**
 * runOnce with a stand-in browser (no Chrome): a context that doesn't close in time marks the run
 * as leaving the browser in doubt, so the recorder won't reuse it; context setup counts toward the
 * run's time limit.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'playwright-core';
import { LIMITS } from './limits.js';
import { RecorderError, runOnce } from './run.js';

const TRACE = { commits: [{ rendered: [{}] }], errors: [], truncated: false };

interface FakeOptions {
  closeHangs?: boolean;
  mountFails?: boolean;
  newContextHangs?: boolean;
  /** The page throws this before anything renders (and never renders). */
  throwsBeforeMount?: string;
  /** URLs the page requests while loading (all blocked); a .png is an image request. */
  requests?: string[];
  /** The entry ran (it reached its createRoot), and the first render comes after this long. */
  entryRanThenMountsAfterMs?: number;
  /** Updates keep coming after the last step (an animation). */
  keepsUpdating?: boolean;
}

function fakeBrowser(options: FakeOptions = {}) {
  let routeHandler: ((route: unknown) => unknown) | undefined;
  const listeners = new Map<string, ((value: unknown) => void)[]>();
  const add = (event: string, fn: (value: unknown) => void): void => {
    listeners.set(event, [...(listeners.get(event) ?? []), fn]);
  };
  const emit = (event: string, value: unknown): void => {
    for (const fn of listeners.get(event) ?? []) fn(value);
  };
  const slowMount = options.entryRanThenMountsAfterMs;
  let updates = 1;
  const neverRenders = options.mountFails || (options.throwsBeforeMount !== undefined && slowMount === undefined);
  const page = {
    on: add,
    once: add,
    off: () => {},
    addInitScript: async () => {},
    goto: async () => {
      for (const url of options.requests ?? []) {
        const request = { url: () => url, method: () => 'GET', resourceType: () => (url.endsWith('.png') ? 'image' : 'fetch') };
        await routeHandler?.({ request: () => request, abort: async () => {}, fulfill: async () => {} });
      }
      if (options.throwsBeforeMount) emit('pageerror', new Error(options.throwsBeforeMount));
    },
    waitForFunction: async () => {
      // A mount that never comes: rejects at its timeout (never, for a page that threw first).
      if (options.mountFails) throw new Error('timeout');
      if (slowMount !== undefined) return new Promise((resolve) => setTimeout(resolve, slowMount));
      if (options.throwsBeforeMount) return new Promise(() => {});
    },
    waitForTimeout: async () => {},
    evaluate: async (expression: string) => {
      if (expression.includes('serialize')) return JSON.stringify(TRACE);
      if (expression.includes('entryRan')) return slowMount !== undefined;
      if (options.keepsUpdating && expression === 'window.__RT__.commits.length') return (updates += 1);
      return expression.includes('commits.length') && neverRenders ? 0 : 1;
    },
  };
  const context = {
    route: async (_pattern: string, handler: (route: unknown) => unknown) => {
      routeHandler = handler;
    },
    routeWebSocket: async () => {},
    newPage: async () => page,
    close: vi.fn(() => (options.closeHangs ? new Promise<void>(() => {}) : Promise.resolve())),
  };
  const browser = {
    newContext: () => (options.newContextHangs ? new Promise(() => {}) : Promise.resolve(context)),
  };
  return { browser: browser as unknown as Browser, context };
}

async function outcome(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => 'ok',
    (err: unknown) => err,
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('runOnce', () => {
  it('returns the trace and closes the context', async () => {
    const { browser, context } = fakeBrowser();
    const output = await runOnce(browser, '', '', []);
    expect(output.trace.commits).toHaveLength(1);
    expect(output.timing.settleCapped).toBe(false);
    expect(context.close).toHaveBeenCalledTimes(1);
  });

  it('fails a run whose context does not close in time, and marks the browser as not reusable', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { browser } = fakeBrowser({ closeHangs: true });
    const result = outcome(runOnce(browser, '', '', []));
    await vi.advanceTimersByTimeAsync(LIMITS.closeTimeoutMs);
    const error = await result;
    expect(error).toBeInstanceOf(RecorderError);
    expect((error as RecorderError).kind).toBe('browser');
    expect((error as RecorderError).browserBroken).toBe(true);
  });

  it("keeps a run's own error when the context also fails to close, marked as not reusable", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { browser } = fakeBrowser({ closeHangs: true, mountFails: true });
    const result = outcome(runOnce(browser, '', '', []));
    await vi.advanceTimersByTimeAsync(LIMITS.closeTimeoutMs);
    const error = (await result) as RecorderError;
    expect(error.kind).toBe('mount');
    expect(error.browserBroken).toBe(true);
  });

  it('fails fast, saying nothing rendered, when the code throws before the first render', async () => {
    const { browser } = fakeBrowser({ throwsBeforeMount: 'useCartStore is not a function' });
    const started = performance.now();
    const error = (await outcome(runOnce(browser, '', '', []))) as RecorderError;
    expect(error).toBeInstanceOf(RecorderError);
    expect(error.kind).toBe('mount');
    expect(error.message).toBe('Nothing rendered: the code threw an error before the component could mount.');
    expect(error.details).toEqual(['Uncaught: useCartStore is not a function']);
    // Not the 5 s mount timeout: only the short grace for a render that comes anyway.
    expect(performance.now() - started).toBeLessThan(LIMITS.actionTimeoutMs / 2);
  });

  it('says which requests the page made, since it has no network', async () => {
    const { browser } = fakeBrowser({ requests: ['http://recorder.local/api/users', 'https://api.example.com/x'] });
    const output = await runOnce(browser, '', '', []);
    expect(output.pageErrors).toHaveLength(1);
    expect(output.pageErrors[0]).toMatch(/^No network: the recorded page has no network access, so these requests failed: GET \/api\/users, GET https:\/\/api\.example\.com\/x\. /);
    expect(output.pageErrors[0]).toContain('replace the request with static data');
  });

  it("doesn't name blocked images, and drops query strings (they may hold a key)", async () => {
    const { browser } = fakeBrowser({ requests: ['http://recorder.local/logo.png', 'https://api.example.com/forecast?city=berlin&apikey=SECRET'] });
    const output = await runOnce(browser, '', '', []);
    expect(output.pageErrors).toHaveLength(1);
    expect(output.pageErrors[0]).toContain('these requests failed: GET https://api.example.com/forecast?…. ');
    expect(output.pageErrors[0]).not.toContain('SECRET');
    expect(output.pageErrors[0]).not.toContain('logo.png');
    const images = fakeBrowser({ requests: ['http://recorder.local/logo.png'] });
    expect((await runOnce(images.browser, '', '', [])).pageErrors).toEqual([]);
  });

  it('waits for a slow first render when the entry ran and something else threw', async () => {
    const { browser } = fakeBrowser({ throwsBeforeMount: 'Failed to fetch (unhandled rejection)', entryRanThenMountsAfterMs: LIMITS.mountErrorGraceMs + 300 });
    const output = await runOnce(browser, '', '', []);
    expect(output.trace.commits).toHaveLength(1);
    expect(output.pageErrors).toEqual(['Uncaught: Failed to fetch (unhandled rejection)']);
  });

  it('puts the blocked requests in the error when the run then fails', async () => {
    const { browser } = fakeBrowser({ requests: ['http://recorder.local/api/users'], mountFails: true });
    const error = (await outcome(runOnce(browser, '', '', []))) as RecorderError;
    expect(error.kind).toBe('mount');
    expect(error.details[0]).toContain('GET /api/users');
  });

  it('stops waiting for updates after the last step at the limit, and says so in the timing', async () => {
    const { browser } = fakeBrowser({ keepsUpdating: true });
    const output = await runOnce(browser, '', '', []);
    expect(output.timing.settleCapped).toBe(true);
    expect(output.timing.settleMs).toBeGreaterThanOrEqual(LIMITS.settleMaxMs - 1);
    expect(output.timing.settleMs).toBeLessThan(LIMITS.settleMaxMs + 1000);
  });

  it('counts creating the context toward the run time limit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { browser } = fakeBrowser({ newContextHangs: true });
    const result = outcome(runOnce(browser, '', '', []));
    await vi.advanceTimersByTimeAsync(LIMITS.runTimeoutMs + LIMITS.closeTimeoutMs);
    const error = (await result) as RecorderError;
    expect(error.kind).toBe('timeout');
    expect(error.browserBroken).toBe(true);
  });

  it('stops when the call is cancelled, without marking the browser', async () => {
    const { browser } = fakeBrowser();
    const abort = new AbortController();
    abort.abort();
    const error = (await outcome(runOnce(browser, '', '', [], abort.signal))) as RecorderError;
    expect(error.message).toContain('cancelled');
    expect(error.browserBroken).toBe(false);
  });
});
