/**
 * Per-session event log — file-system contract tests.
 *
 * Covers: append + tail round-trip, rotate-on-new-build clears the
 * active file, missing file is silent, malformed lines are skipped.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

// @ts-expect-error — plain JS module
import {
  configureEventLog,
  appendEvent,
  rotateForNewBuild,
  readRecentEvents,
  MAX_ROTATED_EVENT_LOGS,
} from '../agent/sessionEventLog.js';

let tmp: string;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'session-event-log-'));
  configureEventLog({ baseDir: tmp });
});

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('sessionEventLog', () => {
  it('never writes or reads outside the log root for traversal session ids', async () => {
    const outside = path.join(path.dirname(tmp), `escaped-${path.basename(tmp)}`);
    for (const id of ['..', '../x', `../${path.basename(outside)}`, 'a/../../b', '/abs']) {
      await expect(appendEvent(id, 'progress', { x: 1 })).resolves.toBeUndefined();
      await expect(rotateForNewBuild(id)).resolves.toBeUndefined();
      await expect(readRecentEvents(id)).resolves.toEqual([]);
    }
    await expect(fs.access(outside)).rejects.toThrow();
    await expect(fs.access(path.join(path.dirname(tmp), 'events.jsonl'))).rejects.toThrow();
  });

  it('appends and tails events in order', async () => {
    await appendEvent('s1', 'progress', { step: 'one' });
    await appendEvent('s1', 'progress', { step: 'two' });
    await appendEvent('s1', 'completion', { ok: true });
    const events = await readRecentEvents('s1');
    expect(events.map((e) => e.type)).toEqual(['progress', 'progress', 'completion']);
    expect(events[1].payload).toEqual({ step: 'two' });
  });

  it('tail respects the requested limit', async () => {
    for (let i = 0; i < 10; i++) await appendEvent('s2', 'progress', { i });
    const last3 = await readRecentEvents('s2', { tail: 3 });
    expect(last3.map((e) => e.payload.i)).toEqual([7, 8, 9]);
  });

  it('rotateForNewBuild starts a fresh active file', async () => {
    await appendEvent('s3', 'progress', { step: 'pre-rotate' });
    await rotateForNewBuild('s3');
    await appendEvent('s3', 'progress', { step: 'post-rotate' });
    const active = await readRecentEvents('s3');
    expect(active).toHaveLength(1);
    expect(active[0].payload.step).toBe('post-rotate');
    // Rotated file still exists alongside
    const dir = path.join(tmp, 's3');
    const entries = await fs.readdir(dir);
    expect(entries.some((f) => f.startsWith('events.') && f.endsWith('.jsonl') && f !== 'events.jsonl')).toBe(true);
  });

  it('returns [] for a session that never logged anything', async () => {
    const events = await readRecentEvents('never');
    expect(events).toEqual([]);
  });

  it('skips malformed JSONL lines without throwing', async () => {
    await appendEvent('s4', 'progress', { step: 'good' });
    // Corrupt the file with a bad line
    await fs.appendFile(path.join(tmp, 's4', 'events.jsonl'), 'not-json\n');
    await appendEvent('s4', 'progress', { step: 'good-again' });
    const events = await readRecentEvents('s4');
    expect(events.map((e) => e.payload.step)).toEqual(['good', 'good-again']);
  });

  it('appendEvent never throws on bogus sessionId', async () => {
    await expect(appendEvent('', 'progress', {})).resolves.not.toThrow();
    await expect(appendEvent(undefined as unknown as string, 'progress', {})).resolves.not.toThrow();
  });

  it('rotateForNewBuild is a no-op when no log exists yet', async () => {
    await rotateForNewBuild('fresh');
    const events = await readRecentEvents('fresh');
    expect(events).toEqual([]);
  });

  it('keeps only the newest rotated logs', async () => {
    const dir = path.join(tmp, 'busy');
    await fs.mkdir(dir, { recursive: true });
    for (let i = 0; i < 25; i += 1) {
      await fs.writeFile(path.join(dir, `events.${1_000 + i}.jsonl`), '{}\n');
    }
    await appendEvent('busy', 'progress', { step: 'x' });
    await rotateForNewBuild('busy');

    const rotated = (await fs.readdir(dir)).filter((f) => /^events\.\d+\.jsonl$/.test(f)).sort();
    expect(rotated).toHaveLength(MAX_ROTATED_EVENT_LOGS);
    // The build that just rotated is kept; the oldest ones are gone.
    expect(rotated).not.toContain('events.1000.jsonl');
    expect(rotated).toContain('events.1024.jsonl');
  });
});

