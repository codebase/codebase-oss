/**
 * conversationFile — Q-36 Phase 4: LZ4 disk-side compression
 *
 * Tests that writeConversationFile splits large conversations into an
 * LZ4-compressed archive + live markdown tail, and that readConversationFile
 * transparently merges them back on restore.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { tmpdir } from 'os';
import { join } from 'path';
import { promises as fs } from 'fs';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

// Stub Convex so dual-write doesn't crash
vi.mock('../lib/convexClient.js', () => ({
  convexMutation: vi.fn().mockResolvedValue(undefined),
  convexQuery: vi.fn().mockResolvedValue(undefined),
}));

// Stub sanitizer — pass-through
vi.mock('../agent/promptSanitizer.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sanitizeMessages: (msgs: any[]) => ({ messages: msgs, redacted: false, count: 0, types: [] }),
}));

import {
  serializeConversation,
  writeConversationFile,
  readConversationFile,
} from '../agent/conversationFile.js';

// ── Helpers ─────────────────────────────────────────────────────────

function makeMessages(count: number) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const msgs: any[] = [];
  for (let i = 0; i < count; i++) {
    msgs.push({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Message ${i}: ${'x'.repeat(800)}`, // ~800 bytes each
    });
  }
  return msgs;
}

let testDir: string;

beforeEach(async () => {
  testDir = join(tmpdir(), `cf-lz4-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.mkdir(testDir, { recursive: true });
});

afterEach(async () => {
  try { await fs.rm(testDir, { recursive: true, force: true }); } catch {}
});

// ── Tests ───────────────────────────────────────────────────────────

describe('Q-36 disk-side compression', () => {
  describe('with MESSAGE_COMPRESSION_ENABLED=1', () => {
    const origEnv = process.env.MESSAGE_COMPRESSION_ENABLED;

    beforeEach(() => { process.env.MESSAGE_COMPRESSION_ENABLED = '1'; });
    afterEach(() => {
      if (origEnv === undefined) delete process.env.MESSAGE_COMPRESSION_ENABLED;
      else process.env.MESSAGE_COMPRESSION_ENABLED = origEnv;
    });

    it('creates archive when CONVERSATION.md exceeds 100KB', async () => {
      // ~150 messages × ~800 bytes ≈ 120KB > 100KB threshold
      const msgs = makeMessages(150);
      await writeConversationFile(testDir, msgs);

      const archivePath = join(testDir, 'CONVERSATION.archive.lz4');
      const livePath = join(testDir, 'CONVERSATION.md');

      // Both files should exist
      await expect(fs.access(archivePath)).resolves.toBeUndefined();
      await expect(fs.access(livePath)).resolves.toBeUndefined();

      // Live file should be smaller than full serialization
      const liveContent = await fs.readFile(livePath, 'utf-8');
      const fullContent = serializeConversation(msgs);
      expect(liveContent.length).toBeLessThan(fullContent.length);

      // Archive should be compressed (smaller than JSON of archived messages)
      const archiveBytes = await fs.readFile(archivePath);
      const splitIdx = Math.floor(msgs.length * 0.8);
      const archivedJson = JSON.stringify(msgs.slice(0, splitIdx));
      expect(archiveBytes.length).toBeLessThan(Buffer.byteLength(archivedJson, 'utf-8'));
    });

    it('round-trips: read merges archive + live tail into full history', async () => {
      const msgs = makeMessages(150);
      await writeConversationFile(testDir, msgs);

      const restored = await readConversationFile(testDir);
      expect(restored).not.toBeNull();
      expect(restored!.length).toBe(msgs.length);

      // Spot-check first and last messages
      expect(restored![0].content).toContain('Message 0');
      expect(restored![restored!.length - 1].content).toContain(`Message ${msgs.length - 1}`);
    });

    it('merges with existing archive on subsequent writes', async () => {
      const batch1 = makeMessages(150);
      await writeConversationFile(testDir, batch1);

      // Second write with more messages
      const batch2 = makeMessages(200);
      await writeConversationFile(testDir, batch2);

      const restored = await readConversationFile(testDir);
      expect(restored).not.toBeNull();
      // Should contain batch2 messages (full rewrite replaces)
      expect(restored!.length).toBeGreaterThanOrEqual(batch2.length);
    });

    it('does not compress when under threshold', async () => {
      const msgs = makeMessages(10); // ~8KB, well under 100KB
      await writeConversationFile(testDir, msgs);

      const archivePath = join(testDir, 'CONVERSATION.archive.lz4');
      await expect(fs.access(archivePath)).rejects.toThrow();

      const restored = await readConversationFile(testDir);
      expect(restored).not.toBeNull();
      expect(restored!.length).toBe(msgs.length);
    });
  });

  describe('with MESSAGE_COMPRESSION_ENABLED unset (default off)', () => {
    const origEnv = process.env.MESSAGE_COMPRESSION_ENABLED;

    beforeEach(() => { delete process.env.MESSAGE_COMPRESSION_ENABLED; });
    afterEach(() => {
      if (origEnv !== undefined) process.env.MESSAGE_COMPRESSION_ENABLED = origEnv;
    });

    it('writes full markdown without creating archive', async () => {
      const msgs = makeMessages(150);
      await writeConversationFile(testDir, msgs);

      const archivePath = join(testDir, 'CONVERSATION.archive.lz4');
      await expect(fs.access(archivePath)).rejects.toThrow();

      // Full markdown should exist
      const livePath = join(testDir, 'CONVERSATION.md');
      const content = await fs.readFile(livePath, 'utf-8');
      expect(content).toContain('Message 0');
      expect(content).toContain(`Message ${msgs.length - 1}`);
    });
  });

  describe('readConversationFile backward compatibility', () => {
    it('reads legacy uncompressed CONVERSATION.md when no archive exists', async () => {
      const msgs = makeMessages(20);
      const content = serializeConversation(msgs);
      await fs.writeFile(join(testDir, 'CONVERSATION.md'), content, 'utf-8');

      const restored = await readConversationFile(testDir);
      expect(restored).not.toBeNull();
      expect(restored!.length).toBe(msgs.length);
    });

    it('returns null when neither file exists', async () => {
      const restored = await readConversationFile(testDir);
      expect(restored).toBeNull();
    });
  });
});
