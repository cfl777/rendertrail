// Real-code check: runs a corpus of real-world React components through the BUILT server over stdio
// (dist/server.js, the way Claude Desktop and Claude Code start it) and writes a JSON + Markdown
// report. `node scripts/real-code-check.mjs [case-id ...] [--out dir] [--cache dir] [--offline]`.
// Needs `npm run build` first. Dev-only: it is not part of `npm test` or CI.
//
// Two kinds of cases:
//   - corpus/manifest.json "cases": third-party open-source code at a pinned commit. The files are
//     downloaded from raw.githubusercontent.com into a cache folder (outside the repo; --cache, by
//     default <tmp>/rendertrail-corpus-src) and never committed. Nothing from those repos is run
//     with Node: their files only go to inspect_render, which runs them in the network-blocked
//     headless browser, exactly as a user's files would run. A case can take its files from a
//     react.dev <Sandpack> block ("markdown" + "sandpack": the n-th block, 1-based).
//   - corpus/patterns/<name>/case.json: our own small files for real-world patterns (MIT).
//
// Each case says what a careful human expects ("expect"): a finding (rule, component, prop, file:line),
// "none" (no main problem), "no-steps" (no update followed the input) or "error" (can't record; the
// text must mention every string in "mentions"). The report gives an automatic verdict per case;
// the owner's classification (correct / wrong / missed / clear error / confusing error) goes in
// docs/real-code-check.md.
//
// Network: this script downloads the pinned files (HTTPS to GitHub) unless --offline; the server it
// starts records with no network, and runs go to a temp folder with counting forced off.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const outDir = path.resolve(option('--out', path.join(os.tmpdir(), 'rendertrail-real-code-check')));
const cacheDir = path.resolve(option('--cache', path.join(os.tmpdir(), 'rendertrail-corpus-src')));
const server = path.resolve(option('--server', path.join(root, 'dist', 'server.js')));
const offline = flag('--offline');
const only = new Set(args);

if (!existsSync(server)) {
  console.error(`${server} is missing: run npm run build first.`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

async function download(repo, commit, file) {
  const local = path.join(cacheDir, repo.replace('/', '__'), commit, ...file.split('/'));
  if (existsSync(local)) return readFileSync(local, 'utf8');
  if (offline) throw new Error(`not in the cache (--offline): ${repo}@${commit}/${file}`);
  const url = `https://raw.githubusercontent.com/${repo}/${commit}/${file}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const text = await response.text();
  mkdirSync(path.dirname(local), { recursive: true });
  writeFileSync(local, text);
  return text;
}

/** The files of the n-th <Sandpack> block (1-based) in a react.dev page, as the sandbox holds them. */
function sandpackFiles(markdown, n) {
  const blocks = [...markdown.matchAll(/<Sandpack[^>]*>([\s\S]*?)<\/Sandpack>/g)];
  const block = blocks[n - 1]?.[1];
  if (!block) throw new Error(`no <Sandpack> block #${n} (the page has ${blocks.length})`);
  const files = [];
  for (const fence of block.matchAll(/^```(\w+)([^\n]*)\n([\s\S]*?)^```\s*$/gm)) {
    const [, lang, rawMeta, body] = fence;
    if (!['js', 'jsx', 'ts', 'tsx', 'css'].includes(lang)) continue;
    // Drop highlight and compiler metadata ({…}, [[…]]) and keep the path, if any.
    const meta = rawMeta.replace(/\{.*\}/g, ' ').replace(/\[\[.*\]\]/g, ' ');
    const named = meta.split(/\s+/).find((token) => /^[\w./-]+\.(js|jsx|ts|tsx|css)$/.test(token));
    const file = named ?? (lang === 'css' ? 'src/styles.css' : 'src/App.js');
    files.push({ path: file.startsWith('src/') ? file : `src/${file}`, content: body });
  }
  return files;
}

async function ossFiles(c) {
  if (c.markdown) {
    const md = await download(c.repo, c.commit, c.markdown);
    const files = sandpackFiles(md, c.sandpack);
    return c.files ? files.filter((f) => c.files.includes(f.path)) : files;
  }
  return Promise.all(
    c.files.map(async (file) => ({ path: file, content: await download(c.repo, c.commit, c.root ? `${c.root}/${file}` : file) })),
  );
}

function patternCases() {
  const dir = path.join(root, 'corpus', 'patterns');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(path.join(dir, name, 'case.json')))
    .sort()
    .map((name) => {
      const caseDir = path.join(dir, name);
      const spec = JSON.parse(readFileSync(path.join(caseDir, 'case.json'), 'utf8'));
      const files = [];
      const walk = (sub) => {
        for (const entry of readdirSync(path.join(caseDir, sub), { withFileTypes: true })) {
          const rel = sub ? `${sub}/${entry.name}` : entry.name;
          if (entry.isDirectory()) walk(rel);
          else if (rel !== 'case.json') files.push({ path: rel, content: readFileSync(path.join(caseDir, rel), 'utf8') });
        }
      };
      walk('');
      return { id: `pattern/${name}`, kind: 'pattern', project: 'pattern (ours, MIT)', ...spec, loadFiles: async () => files };
    });
}

function manifestCases() {
  const manifest = JSON.parse(readFileSync(path.join(root, 'corpus', 'manifest.json'), 'utf8'));
  return manifest.cases.map((c) => ({ kind: 'oss', ...c, loadFiles: () => ossFiles(c) }));
}

// ---------------------------------------------------------------------------
// A stdio MCP client (as in scripts/time-run.mjs)
// ---------------------------------------------------------------------------

function startServer(env) {
  const child = spawn(process.execPath, [server], { stdio: ['pipe', 'pipe', 'inherit'], env });
  const pending = new Map();
  let buffer = '';
  let nextId = 0;
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      if (message.id !== undefined) pending.get(message.id)?.(message);
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const rpc = (method, params) =>
    new Promise((resolve) => {
      nextId += 1;
      pending.set(nextId, resolve);
      send({ id: nextId, method, params });
    });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const ready = rpc('initialize', { protocolVersion: '2025-06-18', capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }, clientInfo: { name: 'real-code-check', version: '0' } }).then(() =>
    send({ method: 'notifications/initialized' }),
  );
  return {
    ready,
    call: (input) => rpc('tools/call', { name: 'inspect_render', arguments: input }),
    async stop() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

/** An automatic check against what the case expects. The owner's classification is in the docs. */
function verdict(expect, result) {
  const out = result.structuredContent ?? {};
  const text = result.content?.map((c) => c.text).join('\n') ?? '';
  const findings = out.findings ?? [];
  const problems = [];
  if (expect.outcome === 'error') {
    if (!out.error) problems.push(`expected an error, got ${findings.length} finding(s)`);
    for (const m of expect.mentions ?? []) if (!text.includes(m)) problems.push(`the text doesn't mention "${m}"`);
  } else if (out.error) {
    problems.push(`couldn't record: ${out.error.message}`);
  } else if (expect.outcome === 'none' || expect.outcome === 'no-steps') {
    if (findings.length) problems.push(`expected no finding, got: ${findings.map((f) => f.id).join(', ')}`);
    if (expect.outcome === 'no-steps' && out.keystroke?.steps !== 0) problems.push(`expected no steps, got ${out.keystroke?.steps}`);
  } else if (expect.outcome === 'finding') {
    const top = findings[0];
    const match = (f) =>
      f.rule === expect.rule &&
      f.component === expect.component &&
      (!expect.prop || f.prop?.name === expect.prop) &&
      (!expect.at || (f.location && `${f.location.file}:${f.location.line}` === expect.at));
    if (!findings.some(match)) {
      problems.push(
        `expected ${expect.rule} ${expect.component}${expect.prop ? `.${expect.prop}` : ''}${expect.at ? ` at ${expect.at}` : ''}; got ${
          findings.map((f) => `${f.id}${f.location ? ` at ${f.location.file}:${f.location.line}` : ''}`).join(', ') || 'no finding'
        }`,
      );
    } else if (!match(top)) {
      problems.push(`expected finding is not the top one (top: ${top.id})`);
    }
    for (const id of expect.notFindings ?? []) if (findings.some((f) => f.id === id)) problems.push(`must not report ${id}`);
  }
  for (const m of expect.textMentions ?? []) if (!text.includes(m)) problems.push(`the text doesn't mention "${m}"`);
  for (const m of expect.notTextMentions ?? []) if (text.includes(m)) problems.push(`the text mentions "${m}"`);
  return { pass: problems.length === 0, problems };
}

function oneLine(result) {
  const out = result.structuredContent ?? {};
  if (out.error) return `error (${out.error.kind}): ${out.error.message}`;
  const f = out.findings?.[0];
  const k = out.keystroke;
  if (!f) return k?.steps === 0 ? 'no steps (no update after input)' : `no main problem; ${k?.msPerStep} ms per ${k?.unit}`;
  return `${f.rule} ${f.component}${f.prop ? `.${f.prop.name}` : ''}${f.location ? ` at ${f.location.file}:${f.location.line}` : ''}; ${k?.msPerStep} ms per ${k?.unit}`;
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const cases = [...manifestCases(), ...patternCases()].filter((c) => only.size === 0 || only.has(c.id));
if (!cases.length) {
  console.error('No cases matched.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const runsDir = mkdtempSync(path.join(os.tmpdir(), 'rendertrail-rcc-runs-'));
const env = { ...process.env, RENDERTRAIL_RUNS_DIR: runsDir, RENDERTRAIL_TELEMETRY: '0' };
const report = [];
const mcp = startServer(env);
try {
  await mcp.ready;
  for (const c of cases) {
    let files;
    try {
      files = await c.loadFiles();
    } catch (err) {
      report.push({ id: c.id, project: c.project, skipped: `couldn't fetch the files: ${err.message}` });
      console.log(`- ${c.id}: SKIPPED (${err.message})`);
      continue;
    }
    const input = { files, entry: c.entry, exportName: c.exportName ?? 'default', steps: c.steps, ...(c.props ? { props: c.props } : {}) };
    const started = performance.now();
    const reply = await mcp.call(input);
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    const result = reply.result ?? { content: [{ type: 'text', text: `JSON-RPC error: ${JSON.stringify(reply.error)}` }], structuredContent: { error: { kind: 'rpc', message: reply.error?.message ?? 'unknown' } } };
    const check = verdict(c.expect, result);
    const entry = {
      id: c.id,
      project: c.project,
      repo: c.repo,
      commit: c.commit,
      files: files.map((f) => f.path),
      expect: c.expect,
      pass: check.pass,
      problems: check.problems,
      outcome: oneLine(result),
      seconds,
      text: result.content?.map((x) => x.text).join('\n') ?? '',
      structured: result.structuredContent,
    };
    report.push(entry);
    console.log(`- ${c.id}: ${check.pass ? 'as expected' : 'NOT AS EXPECTED'} (${seconds} s) ${entry.outcome}${check.problems.length ? `\n    ${check.problems.join('\n    ')}` : ''}`);
  }
} finally {
  await mcp.stop();
  rmSync(runsDir, { recursive: true, force: true });
}

const md = [
  '# Real-code check',
  '',
  `${report.filter((r) => r.pass).length} of ${report.length} cases as expected${report.some((r) => r.skipped) ? `, ${report.filter((r) => r.skipped).length} skipped` : ''}.`,
  '',
  '| case | project | expected | got | as expected |',
  '|---|---|---|---|---|',
  ...report.map((r) =>
    r.skipped
      ? `| ${r.id} | ${r.project} | | skipped: ${r.skipped} | – |`
      : `| ${r.id} | ${r.project} | ${r.expect.outcome}${r.expect.component ? ` ${r.expect.rule} ${r.expect.component}${r.expect.at ? ` at ${r.expect.at}` : ''}` : ''} | ${r.outcome.replace(/\|/g, '\\|')} | ${r.pass ? 'yes' : `no: ${r.problems.join('; ').replace(/\|/g, '\\|')}`} |`,
  ),
  '',
  ...report.filter((r) => !r.skipped).flatMap((r) => [`## ${r.id}`, '', `Expected: ${r.expect.note ?? r.expect.outcome}`, '', '```', r.text, '```', '']),
].join('\n');
writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(path.join(outDir, 'report.md'), md);
console.log(`\nReport: ${path.join(outDir, 'report.md')} and report.json`);
console.log(md.split('\n').slice(0, report.length + 6).join('\n'));
