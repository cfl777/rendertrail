# Review: compact-structured-result

Self-review on 2026-12-15. Scope: `forHost` in `src/server/server.ts` (structuredContent only for hosts
that advertise MCP Apps), its unit test, three golden/script clients that read the card data now
advertising MCP Apps, and the HANDOFF §5 note.

## Findings

- The filter follows the ext-apps pattern (`getUiCapability`, the same check its docs show for a
  text-only fallback). Claude Desktop's own log shows it sends
  `extensions["io.modelcontextprotocol/ui"].mimeTypes = ["text/html;profile=mcp-app"]`, so the card keeps its data there.
- The HTTP server (`start.ts`) builds a server per session through `createServer`, so each session
  checks its own client's capabilities.
- The card already handles a result without structuredContent (it shows the text as a problem
  instead of waiting), so a host that shows the card but doesn't advertise the extension degrades, it doesn't hang.
- `_meta` (timing for `scripts/time-run.mjs`) is kept for every host.

Checked: typecheck, 293 unit tests, golden tests on React 19 (61 passed, 1 skipped), and the built
server called over stdio on laggy-search: without the capability the result is `content` + `_meta`
only; with it, structuredContent (8.8 KB) is there and the text is the same.

Resolved: nothing open.
