import type { CallToolResult } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { forHost } from './server.js';

const result: CallToolResult = {
  content: [{ type: 'text', text: 'Typing "hello" (5 letters): 20.4 ms per letter.' }],
  structuredContent: { schemaVersion: 1 },
  _meta: { 'rendertrail/timing': { totalMs: 1 } },
};

describe('forHost', () => {
  it('keeps the card data for a host that shows MCP Apps (Claude Desktop)', () => {
    const capabilities = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };
    expect(forHost(result, capabilities)).toEqual(result);
  });

  it('sends only the text to a host without MCP Apps (Claude Code), so the model reads the text', () => {
    for (const capabilities of [undefined, {}, { extensions: { 'io.modelcontextprotocol/ui': {} } }]) {
      const sent = forHost(result, capabilities);
      expect(sent).not.toHaveProperty('structuredContent');
      expect(sent.content).toEqual(result.content);
      expect(sent._meta).toEqual(result._meta);
    }
  });
});
