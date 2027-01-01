import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { refusalLevel } from './refusals';

describe('MCP refusals', () => {
  it('log the protocol version probe as info: the client falls back to a version both speak', () => {
    assert.equal(refusalLevel('Bad Request: Unsupported protocol version: 2026-07-28 (supported versions: 2025-11-25)', 'server/discover'), 'info');
  });

  it('keep every other refusal a warning', () => {
    assert.equal(refusalLevel('Bad Request: Unsupported protocol version: 2026-07-28', 'tools/call'), 'warn');
    assert.equal(refusalLevel('Not Acceptable: Client must accept both application/json and text/event-stream', 'server/discover'), 'warn');
    assert.equal(refusalLevel('Parse error: Invalid JSON', 'object'), 'warn');
  });
});
