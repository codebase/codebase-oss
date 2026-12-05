import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { main, parseArgs } from '../scripts/ops-digest.mjs';

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: { write: (s: string) => out.push(s) }, stderr: { write: (s: string) => err.push(s) } };
}

const payload = { sent: false, lockKey: 'ops-digest:sent:2026-11-02', embed: { title: 'Codebase weekly', fields: [] }, digest: { generatedAt: 'x' } };

describe('scripts/ops-digest.mjs', () => {
  it('defaults to dry-run and prints the embed and digest as JSON', async () => {
    const run = vi.fn().mockResolvedValue(payload);
    const { stdout, stderr, out } = io();
    expect(await main([], { run, stdout, stderr })).toBe(0);
    expect(run).toHaveBeenCalledWith({ mode: 'dry-run', force: false, now: undefined });
    const printed = JSON.parse(out.join(''));
    expect(printed.embed.title).toBe('Codebase weekly');
    expect(printed.digest).toEqual({ generatedAt: 'x' });
    expect(printed.lockKey).toBe(payload.lockKey);
  });

  it('passes --send, --force and --now through and exits 1 when nothing was sent', async () => {
    const run = vi.fn().mockResolvedValue({ ...payload, reason: 'already-sent' });
    const { stdout, stderr, out } = io();
    expect(await main(['--send', '--force', '--now=2026-11-02T09:00:00Z'], { run, stdout, stderr })).toBe(1);
    expect(run).toHaveBeenCalledWith({ mode: 'send', force: true, now: Date.UTC(2026, 10, 2, 9) });
    expect(JSON.parse(out.join(''))).toEqual({ sent: false, reason: 'already-sent', lockKey: payload.lockKey });

    run.mockResolvedValue({ ...payload, sent: true });
    expect(await main(['--send'], { run, stdout, stderr })).toBe(0);
  });

  it('rejects unknown flags and bad timestamps without running', async () => {
    const run = vi.fn();
    const { stdout, stderr, err } = io();
    expect(await main(['--bogus'], { run, stdout, stderr })).toBe(2);
    expect(err.join('')).toMatch(/unknown argument/);
    expect(() => parseArgs(['--now=yesterday'])).toThrow(/ISO timestamp/);
    expect(run).not.toHaveBeenCalled();
  });
});
