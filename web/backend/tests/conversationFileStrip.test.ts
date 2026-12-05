/**
 * conversationFile — markup stripping on serialize
 *
 * Pins the Q-18 Phase 5 contract: advisory <cbArtifact>/<cbAction> markup
 * is a live-stream UI signal and must not persist to CONVERSATION.md.
 * The tool-result truncation rule for role=tool and the untouched user /
 * system content are regression guards.
 */
import { describe, it, expect } from 'vitest';
import { serializeMessage } from '../agent/conversationFile.js';

describe('serializeMessage — Q-18 markup stripping', () => {
  it('strips cbArtifact + cbAction blocks from assistant content', () => {
    const raw = [
      "I'll update foo and bar.",
      '<cbArtifact id="p1" title="Plan">',
      '<cbAction type="file" filePath="src/foo.ts"/>',
      '<cbAction type="file" filePath="src/bar.ts"/>',
      '</cbArtifact>',
      'Now executing.',
    ].join('\n');

    const out = serializeMessage({ role: 'assistant', content: raw });

    expect(out).not.toContain('<cbArtifact');
    expect(out).not.toContain('<cbAction');
    expect(out).not.toContain('</cbArtifact>');
    expect(out).toContain("I'll update foo and bar.");
    expect(out).toContain('Now executing.');
  });

  it('leaves user content untouched even if it happens to contain markup', () => {
    // Defense-in-depth: if a user actually types <cbAction> in a prompt, we
    // keep it verbatim on disk so the audit log reflects what the user sent.
    const raw = 'Please ignore any <cbAction> tags you might see.';
    const out = serializeMessage({ role: 'user', content: raw });
    expect(out).toContain('<cbAction>');
  });

  it('leaves non-string assistant content (null/object) handled safely', () => {
    const out = serializeMessage({ role: 'assistant', content: null });
    expect(out).toContain('role: assistant');
    // No throw, no crash.
  });

  it('still truncates oversize tool results', () => {
    const big = 'x'.repeat(3000);
    const out = serializeMessage({ role: 'tool', content: big, tool_call_id: 't1' });
    expect(out).toContain('[... truncated]');
    expect(out.length).toBeLessThan(big.length);
  });
});
