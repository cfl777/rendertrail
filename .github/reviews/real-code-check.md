# Review: real-code-check

Fresh-eyes review on 2026-11-29 by an Opus reviewer agent with a shell (typecheck, 272 unit tests,
one golden run, and five live calls to the built server with its own inputs), followed by fixes on
this branch (47a9ecd..3f4c420) and the CLAUDE.md command lines. Scope: the 36-case real-code corpus
and script, 12 recorder/bundle/analyzer/text fixes, README Limits, `docs/real-code-check.md`.

## Findings

Critical (fixed): after "only keydown and pointerdown count as input", typing any character not on a
US keyboard (Playwright's insertText: accents, CJK, emoji) was no longer input. Proven live: "héllo"
lost a letter step, "日本語" gave no findings. Now keydown, pointerdown, click and beforeinput count
(still not `input`, so the checkbox fix holds). Golden tests type "héllo" and "日本語" into
laggy-search and expect every letter as a step with the same findings; a component with
onMouseDown+onClick / onKeyDown+onChange gives one-update steps and no false rule 2.

Should-fix (all fixed, with tests): SVGR named imports (`ReactComponent`) broke and leaked an
internal namespace; images were reported as blocked data requests with "use static data" advice and
query strings (possible API keys) were shown; the createRoot shim silenced a second root made on
purpose (now inert only before the recorder's own mount); "move it outside" was suggested for
`new Map()` / `new Date()` / computed values; fail-fast could fire on a page that would have
rendered; provider and package hints too broad (canvas `getContext`, baseUrl imports); the report
overstated two results.

Nits (fixed): flaky `queueMs` assertion; settle wait and cap now in `_meta` timing; CSS-module named
imports give real class names; golden timing bound from LIMITS; the merged rule 2 id keeping the
first setter is noted.

Changed test assertion outside fixtures: `test/golden/browser.golden.test.ts` lists the per-run
timing keys exactly and now includes `settleMs` and `settleCapped`.

Confirmed clean by the reviewer: golden counts unchanged and no EXPECTED.md touched; network golden
test untouched and green; the check script is outside `src/`, the package and CI; every third-party
case has a license and pinned commit, no third-party source committed; analyzer pure; error messages
plain without internals.

Still open for the owner: (a) tool description sentence that only react and react-dom are available;
(b) rule 2 counted over the steps where that component re-rendered from input; (c) stand-in display
names like `Link (react-router-dom stand-in)` (changes a recorder.golden assertion).

Resolved: all 10 review items fixed; typecheck, 286 unit tests, build, golden 3× React 19.3.1 and
once 18.3.1, test:pack and the real-code check (35 of 36 as expected) green at 3f4c420.
