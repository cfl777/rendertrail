# Real-code check (before the private beta)

Rendertrail 0.1.0 was proven on six small fixtures written for it. Beta testers will send real
components, so this check ran 36 real-world cases through the built server, the way Claude Desktop
and Claude Code call it, to find what breaks or misleads first. Date: 2026-11-29, Windows 11,
Chrome 158, React 19.3.1.

- **19 cases are real open-source code** at a pinned commit: react.dev's own sandboxes, TodoMVC,
  a React fixture, TanStack Query and Table, Redux, shadcn/ui, Excalidraw and two Next.js
  examples. They're listed in [`corpus/manifest.json`](../corpus/manifest.json) with repo, commit,
  license, files, steps and what a careful person expects. Their source is downloaded at run time
  and never committed.
- **17 cases are our own small files** for common patterns (routers, providers, stores, CSS and
  images, path aliases, `"use client"`, data fetching, huge lists, class parents, lazy, portals,
  external stores, reducers, forwardRef), in [`corpus/patterns/`](../corpus/patterns/), each with
  its expected outcome in `case.json`, written before the first run.

Run it again with `npm run build && node scripts/real-code-check.mjs` (dev only; it downloads the
pinned files from GitHub, then everything runs locally with the page's network blocked). It writes
`report.md` and `report.json` to a temp folder and prints the table.

## Outcomes

✔ right answer · ⚠ couldn't record, and the answer says clearly why and what to send ·
✘ wrong, missed, or a confusing error · "before" is 0.1.0 (origin/main), "after" is this branch.

| Case | Project or pattern | Before | After | In one line |
|---|---|---|---|---|
| reactdev/usecallback-slow | react.dev useCallback sandbox | ✔ | ✔ | ShippingForm (memo) re-renders, `onSubmit` new each render, ProductPage.js:13; 500 ms per click |
| reactdev/usecallback-fixed | react.dev useCallback sandbox | ✔ | ✔ | No main problem |
| reactdev/usememo-list-slow | react.dev useMemo sandbox | ✘ | ✔ | Said "created at TodoList.js:9" (the line that passes it); now :5, where `filterTodos(…)` makes the array, with the useMemo code |
| reactdev/usememo-list-fixed | react.dev useMemo sandbox | ✔ | ✔ | No main problem |
| reactdev/memo-greeting | react.dev memo sandbox | ✔ | ✔ | No main problem |
| reactdev/effect-todolist-clicks | react.dev "You Might Not Need an Effect" | ✘ | ✔ | Missed: each checkbox click was split in two steps; now one extra update on 3 of 3 clicks, App.js:15 |
| reactdev/effect-todolist-typing | same, typing then clicking | ✘ | ✔ | Was missed: the effect runs on 2 of 6 steps (the typed letters don't re-render TodoList). With the owner-approved threshold it counts over the steps that re-render TodoList: reported |
| reactdev/effect-editcontact | react.dev EditContact | ✘ | ✔ | Was two findings for one effect, "on 2 of 3 clicks"; now one finding (name and email), every click |
| todomvc/react | TodoMVC (react-router-dom, classnames, CSS) | ✔ | ✔ | No main problem (Item is memo with stable props); the router is a stand-in and the answer says so |
| react/time-slicing | React fixture (class, lodash, self-mounting) | ✘ | ⚠ | Was esbuild's `__entry__.tsx … No matching export`; now "src/index.js has no default export … it mounts a component itself, export it" |
| tanstack-query/basic | TanStack Query example | ✘ | ⚠ | Same as above |
| tanstack-query/basic-app-export | same, exportName App | ✘ | ⚠ | Was a 5 s wait and "QueryClient is not a constructor"; now "no export named App; App is declared but not exported" |
| tanstack-table/filters | TanStack Table example | ✘ | ⚠ | Same as time-slicing |
| redux/todos | Redux todos (react-redux connect) | ✘ | ⚠ | Was a 5 s wait, "didn't render", and "send these files" for npm packages; now fails at once and names react-redux as the likely cause |
| redux/counter-ts | Redux Toolkit counter | ✘ | ⚠ | Same, names @reduxjs/toolkit and react-redux |
| shadcn/data-table-demo | shadcn/ui data table (@/ aliases, Radix, TanStack) | ✘ | ⚠ | Same; aliases resolved, five packages named, one line each instead of one per importer |
| excalidraw/color-input | Excalidraw ColorInput | ✔ | ✔ | No main problem; 2 packages and 6 files not sent are listed apart |
| nextjs/with-zustand-page | Next.js with-zustand | ⚠ | ⚠ | Quotes "Store is missing the provider"; now also says to send a wrapper with the provider |
| nextjs/with-react-hook-form | Next.js with-react-hook-form | ✘ | ⚠ | No update after typing (uncontrolled inputs). Before, it said "send these files" for react-hook-form; now it says the package's behaviour isn't recorded |
| pattern/router-sidebar | `<Link>`, `useNavigate` | ✔ | ✔ | NavItem (memo), inline `style`, Sidebar.tsx:25; the stand-ins below it read "200 Link (react-router-dom stand-in)" |
| pattern/context-provider | hook that throws without its provider | ⚠ | ⚠ | Quotes the thrown message; now adds "send a wrapper that renders the provider" |
| pattern/zustand-store | zustand store hook | ✘ | ⚠ | Was "send these files" for zustand; now names it as the likely cause and what to do |
| pattern/css-and-assets | CSS, CSS module, images not sent | ✘ | ✔ | Finding was right, but images were listed as files to send; now images get a placeholder name (not named in the no-network note) and CSS modules keep their class names |
| pattern/alias-barrel | `@/components` barrel, `export type` | ✔ | ✔ | Avatar (memo), TeamList.tsx:15, no stubs |
| pattern/type-only-import | `import type` from a file not sent | ✔ | ✔ | Rule 2 at UserSearch.tsx:9; the type-only file isn't reported |
| pattern/use-client | `"use client"`, next/link, next/image | ✔ | ✔ | Rule 2 at ProductFilter.tsx:13 |
| pattern/fetch-in-effect | fetch in useEffect, input after load | ✘ | ⚠ | Was "no element matched the selector" plus `net::ERR_FAILED`; now "No network: … GET /api/users … replace the request with static data" |
| pattern/fetch-with-fallback | fetch to an outside API, input works anyway | ✘ | ✔ | Right answer, but the blocked request wasn't mentioned at all; now it is |
| pattern/big-list | 10 000 rows, no memo | ✔ | ✔ | No main problem, 6–11 ms per letter here (busy machine); finishes in 3 s |
| pattern/class-parent | class parent, memo function child | ✔ | ✔ | Widget (memo), Dashboard.tsx:25 |
| pattern/lazy-suspense | React.lazy + Suspense | ✘ | ✔ | Pointed at the JSX line (:14); now at `RAW.map(…)` (:9), like the useMemo case |
| pattern/portal-modal | createPortal to body | ✔ | ✔ | HintList (memo), RenameDialog.tsx:29, 6 of 7 steps |
| pattern/external-store | useSyncExternalStore | ✔ | ✔ | No main problem; store updates count as steps |
| pattern/reducer-in-effect | useReducer dispatch in an effect | ✔ | ✔ | Rule 2, "dispatches to its reducer", OrderForm.tsx:19 |
| pattern/forwardref-memo | memo(forwardRef(…)) | ✔ | ✔ | FancyRow (memo), RowList.tsx:13 |
| pattern/self-mounting-main | main.tsx exports App and calls createRoot | ✘ | ✔ | Silently mounted the app twice into the same page (an extra update, App counted once more); now its createRoot is skipped and the answer says so |

Totals: before 16 ✔, 2 ⚠, 18 ✘. After 24 ✔, 12 ⚠, 0 ✘: all 36 as expected.

The first version of seven rule 1 patterns had rows too cheap to matter (0.4–0.7 ms per letter);
Rendertrail correctly said "no main problem", since rule 1 needs 1 ms wasted per step. They now
do some work per row, like react.dev's own "artificially slow" examples.

## Bugs found and fixed

Each with the test that covers it (unit tests run without a browser; `real-code.golden` needs Chrome).

1. **A checkbox click counted as two inputs.** Chrome fires `input` after React's click update, so
   the update an effect starts looked like new input and rule 2 was missed (react.dev TodoList).
   Before: 3 clicks became 5 steps, no finding. After: 3 steps, rule 2 on 3 of 3. `input` no longer
   counts; `keydown`, `pointerdown`, `click` and `beforeinput` do (`src/recorder/page/instrument.ts`).
   The first version of this fix counted only `keydown` and `pointerdown`; the review found that
   it broke typing characters outside the US keyboard (Playwright types `é` and `日` with insertText:
   `beforeinput` and `input`, no keydown), so "héllo" lost a letter and "日本語" had no steps.
   `beforeinput` fixes that and never fires for a checkbox; `click` and `beforeinput` also keep a
   handler on mousedown or keydown in a step of its own, so the click or change update can't pass for
   an effect's follow-up. One difference remains: for a letter typed with insertText, the effect's
   update can land in the next letter's update, so rule 2 may count one letter fewer ("héllo": 4 of 5).
   Tests: `test/golden/real-code.golden.test.ts` "keeps the update an effect starts after a checkbox
   click…", "counts every letter of "héllo"/"日本語"…", "gives a mousedown or keydown handler its own
   step…".
2. **The last step's follow-up update was lost.** The recording stopped right after the last
   click, before the effect's update. Before: "an extra update on 2 of 3 clicks". After: 3 of 3.
   The recorder now waits until no update has come for 50 ms (at most 500 ms) after the last step
   (`src/recorder/run.ts`, `settle`; `LIMITS.settleQuietMs`). The wait is reported in the call's
   `_meta` timing (`settleMs`, and `settleCapped` when updates were still coming at 500 ms). Tests:
   same golden test, `run.test.ts` "stops waiting for updates after the last step at the limit…".
3. **Rule 1 pointed at the wrong line for a value made by a call.** `const visible = filterTodos(…)`
   was reported as "created at" the JSX line that passes it, with no fix code. Now the declaration
   line and `useMemo(() => filterTodos(todos, tab), [todos, tab])`. A hook result or an alias still
   isn't treated as created there (`src/analyzer/source.ts`, `computedKind`). Such a value (or one
   with `new` or a call inside) is never offered as "move it out of the component": `new Map()`
   there would be shared, `new Date()` frozen (`canHoist`). Tests:
   `src/analyzer/analyze.test.ts` "points at the line that computes a local value…",
   `src/analyzer/source.test.ts` "treats a local value made by a plain call…", "doesn't hoist a value
   made by new or a call…".
4. **One effect setting two states gave two findings** with half a fix each. Now one finding
   naming both, costed once (`src/analyzer/rules.ts`, rule 2). Test: `analyze.test.ts` "reports two
   setters called in the same effect as one finding…". The finding keeps the first setter's id
   (`state-in-effect:EditContact:setName`); compared with a 0.1.0 baseline, the second setter's
   finding (`…:setEmail`) shows as resolved although it was only merged.
5. **A missing export gave an internal esbuild message, or nothing at all.** `export default`
   missing: "`__entry__.tsx:2:8: No matching export in "rt-file:src/index.js"`". A missing named
   export in TypeScript is only an esbuild warning, so nothing rendered and the run waited 5 s.
   Now the entry's exports are checked first: "The entry file src/index.tsx has no export named
   "App". Its exports: none. App is declared … but not exported", plus what to do when the file
   mounts itself (`src/recorder/bundle.ts`, `missingExport`). Tests: `src/recorder/bundle.test.ts`.
6. **A file that mounts itself was mounted twice.** `ReactDOM.createRoot(…).render(<App />)` at the
   bottom of a main.tsx ran beside the recorder's own mount, into the same element (an extra
   update, renders off by one). Now a `createRoot` call while the files load does nothing; after the
   recorder has mounted the entry it's the real one, so a popup a component mounts into its own
   element still renders (the review caught that the first version no-oped that too). The answer
   says so only for a file with a top-level `createRoot` call, as a note, and the card shows it as a
   note, not as an import that wasn't sent (`bundle.ts`, `CLIENT_SHIM`; `ui/src/Card.tsx`). Not
   covered: the legacy `ReactDOM.render` of React 18. Tests: `bundle.test.ts`,
   `src/recorder/stub-runtime.test.ts` (with the popup), golden "mounts the entry's export once…",
   `ui/src/card.test.tsx`.
7. **Code that failed before rendering waited 5 s and said "didn't render".** Now an error before
   the first render fails at once: "Nothing rendered: the code threw an error before the component
   could mount" (`run.ts`). Only when the entry hadn't run yet: once it reached its `createRoot`
   (`__RT__.entryRan`), an error (say an unhandled rejection) waits for a slow first render instead.
   Tests: `src/recorder/run.test.ts` "fails fast…", "waits for a slow first render…", golden "fails
   fast and points at the package stand-in…".
8. **npm packages were described as files to send.** Every stand-in said "send these files if they
   matter", which can't be done for `zustand` or `react-redux`, and nothing linked the crash to
   them. Now packages and missing files are listed apart, each package once with all its importers,
   and an error that looks like a used stand-in (`… is not a function`, `Cannot read properties of
   null`) names the packages as the likely cause (`src/recorder/format.ts`, `src/analyzer/text.ts`,
   `bundle.ts` `stubList`, card copy in `ui/src/Card.tsx`). A bare import from a baseUrl folder
   (`components/Button`) resolves to the sent file, and counts as a missing file, not a package, when
   it wasn't sent. Tests: `src/recorder/format.test.ts`, `bundle.test.ts`.
9. **Blocked network requests were silent.** A component that fetches showed only "no element
   matched the selector" and Chrome's `net::ERR_FAILED`. Now the result says "No network: the
   recorded page has no network access, so these requests failed: GET /api/users. … replace the
   request with static data", in errors and in normal results, as its own line rather than under
   "Errors in the page" (`run.ts`, `blockedRequestsNote`; `src/analyzer/text.ts`). Images, fonts,
   media and stylesheets are still blocked but not named (the first version named the image
   placeholders, so css-and-assets showed a misleading note), and query strings are dropped, since
   they can hold keys. The network golden test is untouched and passes. Tests: `run.test.ts`,
   `analyze.test.ts` "shows the no-network note as its own line…", golden "says the page has no
   network…".
10. **Images were stand-ins listed as files to send; CSS module class names were lost.** Images,
    fonts and media now import as a placeholder name (`logo.svg`), with stand-ins for named imports
    (SVGR's `ReactComponent`); CSS modules map each class to itself, default and named. esbuild
    errors no longer show the recorder's internal namespaces (`rt-asset:`). Tests: `bundle.test.ts`,
    `stub-runtime.test.ts`.
11. **`new` on a stand-in threw** ("QueryClient is not a constructor"). Stand-ins can now be
    constructed (`bundle.ts`, `construct` trap). Test: `stub-runtime.test.ts`.
12. **A provider error got no advice.** "useTheme must be used within a ThemeProvider" now adds:
    send a small wrapper that renders the provider, as the entry. A canvas's "reading 'getContext'"
    isn't taken for a provider error (`format.ts`). Test: `format.test.ts`.

Items 1, 3, 6, 7, 8, 9 and 10 were tightened after a fresh-eyes review of the first version of
this branch, which proved its gaps with live calls; the descriptions above are the final behaviour.

No golden fixture output changed; `fixtures/*/EXPECTED.md` are untouched. One golden test
assertion was extended: `test/golden/browser.golden.test.ts` lists each run's timing keys, which
now include `settleMs` and `settleCapped`.

## What still fails, and why

| What | Why | Recommendation |
|---|---|---|
| 8 of the 19 real cases can't be recorded as sent: 3 on a package stand-in, 4 on a missing export (they use packages too), 1 on a missing provider | Only react and react-dom are bundled; Claude sends file contents, not node_modules | Documented as a limit, and the tool description now says so (decision (a) below), so Claude replaces packages before calling. Real fix is whole-app recording (HANDOFF "Not yet") |
| Rule 2 can't show for an interaction of one click | Since decision (b), rule 2 needs at least 2 affected steps | Documented in README "Limits": click twice or more |
| A broken memo under 1 ms per step gets a bare "No main problem" | By design (threshold) | **Wait for beta feedback**; a one-line "memo is broken here but costs only 0.4 ms" would help juniors |
| Libraries whose behaviour is replaced (react-hook-form, react-query) record without their re-renders | Stand-ins do nothing | Said in the answer now; nothing more to do without real packages |

## Candidate rules and features seen in real code (not built)

- **Context value created inline in the provider** (`value={{ dark, toggle: () => … }}` in the
  ThemeContext pattern): every consumer re-renders on every provider render. This is the "context
  fan-out" rule in HANDOFF §11.
- **Big lists without memo or virtualization** (10 000 rows re-render on each letter). An
  "expensive render" rule could point at the list and suggest memo or virtualization.
- **Effect chains**: react.dev's TodoList has three effects feeding each other (Add causes two
  extra updates). Rule 2 reports the first; a chain length would explain more.
- **Resetting state when a prop changes** (EditContact): the better fix is `key={selectedId}`;
  rule 2's generic "compute during render" is only half right there.
- **Class components** (React's time-slicing demo, the class-parent pattern): PureComponent with
  inline props is common in older code (HANDOFF "Not yet").

## Three things most likely to confuse a beta tester

1. **"Couldn't record" on most components that use npm packages.** State libraries, routers,
   data and table libraries are stand-ins, so code that calls them fails or behaves differently.
   The answer now names the packages and what to do, but the tester first has to accept that
   Rendertrail records a component, not their app.
2. **"No main problem" where they expected one**: a broken memo that costs under 1 ms per step, or
   state set in an effect during an interaction of a single click.
3. **Example files that mount themselves** (`main.tsx` with `createRoot`) and export nothing: the
   answer now says to export the component, but Claude has to edit the file before it can be
   recorded.

## Owner decisions, applied (2026-11-29)

The owner approved all three after the review ("Yes, apply all three").

- **(a) Tool description.** `INSPECT_RENDER_DESCRIPTION` (and `manifest.json`, and HANDOFF §5) now
  says: "Only react and react-dom are available: replace other packages (stores, routers, data
  fetching) with small local versions or static data, and export the component to mount." It
  replaces the older "(replace data fetching with static data)". The corpus sends the files as they
  are, so it measures the recorder, not this sentence; the sentence acts on what Claude sends.
- **(b) Rule 2 threshold.** Rule 2 now counts on at least half of the steps in which that component
  re-rendered, and on at least 2 of them (`src/analyzer/constants.ts`, HANDOFF §7). Findings carry
  `stepsConsidered`, and the text names the denominator in plain words: "an extra update every time
  TodoList re-rendered (2 of 6 steps)" or "on 2 of the 3 clicks that re-rendered App". Every golden
  fixture's findings are unchanged (the analyzer's saved-trace tests and the golden runs check them,
  must-not lists included); reactdev/effect-todolist-typing is now reported. One consequence: an
  interaction of a single click can't show rule 2 (README "Limits").
- **(c) Stand-in names.** A stand-in is shown as what the code calls it, then its import:
  `Link (react-router-dom stand-in)`, `Select.Item (radix-ui stand-in)`, `Image (next/image
  stand-in)` for a default import, so the same name from two packages stays apart. The recorder
  golden test's assertion moved with it (`Chart (chart-lib stand-in)`). The card harness results
  only gained `stepsConsidered`; no screenshot changed, since no harness state shows a stand-in.

Still worth knowing: the merged rule 2 finding keeps the first setter's id
(`state-in-effect:EditContact:setName`), so against a 0.1.0 baseline the second setter's finding
shows as resolved.

## Not done

- tldraw was not used: its license is not MIT or Apache-2.0. Mantine, Docusaurus, the
  react-hook-form repository and the zustand demo were cloned but not used: the components that
  fit need many packages, already covered by shadcn/ui, Redux and the Next.js cases.
