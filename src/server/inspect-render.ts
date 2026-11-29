import type { CallToolResult } from '@modelcontextprotocol/server';
import { analyze } from '../analyzer/index.js';
import { BRAND } from '../brand.js';
import { formatAnalysis } from '../analyzer/text.js';
import { formatError } from '../recorder/format.js';
import { checkInput, recordHoldingLock, withRecordingLock } from '../recorder/index.js';
import { since } from '../recorder/run.js';
import {
  SCHEMA_VERSION,
  type CallTiming,
  type Comparison,
  type InspectRenderInput,
  type InspectRenderOutput,
  type RecordError,
  type StoredRun,
} from '../shared/types.js';
import { compareRuns, missingBaseline } from '../store/compare.js';
import { recordCounts } from '../store/counts.js';
import { listRunIds, loadRun, newRunId, resolveRunsDir, saveRun } from '../store/runs.js';

export const INSPECT_RENDER_DESCRIPTION =
  'Record how a React component renders while someone interacts with it, and explain the main performance problem. ' +
  'Use it when a React UI feels slow or re-renders too often. Pass only the files needed to render the component, ' +
  'the file to mount, and a short interaction, such as typing into an input. Only react and react-dom are available: ' +
  'replace other packages (stores, routers, data fetching) with small local versions or static data, and export the component to mount. ' +
  'Returns the main problem, what it costs and the line to change. To check a fix, call it again with the changed files and `baselineRunId`.';

function errorResult(error: RecordError): CallToolResult {
  const output: InspectRenderOutput = { schemaVersion: SCHEMA_VERSION, error };
  return { content: [{ type: 'text', text: formatError(error) }], structuredContent: { ...output } };
}

/**
 * The inspect_render handler: record, analyze, compare with the baseline, store the run. Never
 * throws: problems are normal results that explain what to fix.
 */
export async function inspectRender(
  input: InspectRenderInput,
  runsDirOverride?: string,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const callStart = performance.now();
  const notes: string[] = [];
  const resolved = resolveRunsDir();
  const dir = runsDirOverride ?? resolved.dir;
  if (!runsDirOverride && resolved.warning) notes.push(`Note: ${resolved.warning}`);
  const invalid = checkInput(input);
  if (invalid) return errorResult(invalid);
  try {
    // The turn covers record, analyze and store: nothing of this call may run during the next call's
    // recording (the analyzer's first TypeScript load blocks Node for a few hundred ms).
    return await withRecordingLock((queueMs) => recordAndAnalyze(input, dir, notes, callStart, queueMs, signal));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return errorResult({ kind: 'internal', message: `The analysis failed: ${message}`, details: [], stubs: [] });
  }
}

async function recordAndAnalyze(
  input: InspectRenderInput,
  dir: string,
  notes: string[],
  callStart: number,
  queueMs: number,
  signal: AbortSignal | undefined,
): Promise<CallToolResult> {
  try {
    const result = await recordHoldingLock(input, { signal }, queueMs);
    if (!result.ok) return errorResult(result.error);
    let start = performance.now();
    const analysis = await analyze({ summary: result.summary, traces: result.traces, files: input.files });
    const analyzeMs = since(start);

    const id = newRunId(new Set(await listRunIds(dir)));
    const run: StoredRun = {
      schemaVersion: SCHEMA_VERSION,
      id,
      createdAt: new Date().toISOString(),
      input: { files: input.files, entry: input.entry, exportName: input.exportName, props: input.props, steps: input.steps },
      summary: result.summary,
      steps: analysis.steps,
      findings: analysis.allFindings,
      keystroke: analysis.keystroke,
    };

    let comparison: Comparison | undefined;
    if (input.baselineRunId) {
      // A broken baseline must never cost the user this run's findings.
      try {
        const baseline = await loadRun(input.baselineRunId, dir);
        comparison = baseline.ok ? compareRuns(input.baselineRunId, baseline.run, run) : missingBaseline(input.baselineRunId, baseline.reason);
      } catch {
        comparison = missingBaseline(input.baselineRunId, 'unreadable');
      }
    }

    let saveError: string | undefined;
    start = performance.now();
    try {
      await saveRun(run, dir);
    } catch (err) {
      saveError = err instanceof Error ? err.message : 'Unknown error';
    }
    const storeMs = since(start);
    const timing: CallTiming = { ...result.timing, analyzeMs, storeMs, totalMs: since(callStart) };

    const output: InspectRenderOutput = {
      schemaVersion: SCHEMA_VERSION,
      run: { id, createdAt: run.createdAt, summary: result.summary, steps: analysis.steps },
      findings: analysis.findings,
      keystroke: analysis.keystroke,
      ...(comparison ? { comparison } : {}),
    };
    // Only when the user opted in (off by default). Not awaited: counting never delays or breaks the result.
    void Promise.resolve()
      .then(() => recordCounts(output))
      .catch(() => {});
    const text = formatAnalysis({
      summary: result.summary,
      steps: analysis.steps,
      findings: analysis.allFindings,
      keystroke: analysis.keystroke,
      runId: id,
      comparison,
      saveError,
    });
    return {
      content: [{ type: 'text', text: [text, ...notes].join('\n') }],
      structuredContent: { ...output },
      // Diagnostics for scripts/time-run.mjs, kept out of structuredContent (which can reach the model).
      _meta: { [BRAND.timingMetaKey]: timing },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return errorResult({ kind: 'internal', message: `The analysis failed: ${message}`, details: [], stubs: [] });
  }
}
