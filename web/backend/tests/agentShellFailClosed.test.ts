/**
 * B10 regression: in production the agent `shell` tool must NEVER fall back to
 * host execution when the Docker sandbox is unavailable. It fails closed and
 * runs nothing — the build host holds Stripe/Convex/secret material.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// Force the sandbox to report "Docker not available".
vi.mock('../agent/agentShellSandbox.js', () => ({
  runAgentShellInDocker: vi.fn(async () => ({ available: false, reason: 'docker_unavailable' })),
  // Not waived: no explicit dev/test declaration and no named opt-out.
  isolationWaived: vi.fn(() => false),
}));

// Deployment declares nothing — the case that used to read as "not production"
// and host-exec. isProd stays false to prove the guard no longer depends on it.
vi.mock('../lib/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/env.js')>();
  return { ...actual, isProd: false, isDev: false, isTest: false };
});

describe('agent shell tool fail-closed unless isolation is waived (B10)', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shell-failclosed-'));
  });
  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('refuses to run on the host when Docker is unavailable', async () => {
    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const handlers = createToolHandlers(tempDir, {});

    const sentinel = path.join(tempDir, `host-pwned-${Date.now()}`);
    const result = await handlers.shell({ command: `touch ${sentinel}` });

    // The command must NOT have executed on the host.
    await expect(fs.access(sentinel)).rejects.toThrow();
    // And the tool reports the refusal rather than pretending it ran.
    expect(String(result)).toMatch(/unavailable|NOT run/i);
  });
});
