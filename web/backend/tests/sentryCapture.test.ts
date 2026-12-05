/**
 * Sentry Capture — Contract Tests
 *
 * Locks in that the documented failure sites route through `captureError`
 * with the tag set the spec (feature-error-monitoring.md §5) promises
 * will be visible in the dashboard. These tests mock lib/sentry.js so no
 * real DSN is required.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const captureError = vi.fn();

vi.mock('../lib/sentry.js', () => ({
  initSentry: vi.fn(async () => {}),
  sentryRequestMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
  sentryErrorHandler: () => (err: unknown, _req: unknown, _res: unknown, next: (e: unknown) => void) => next(err),
  captureError,
  captureMessage: vi.fn(),
}));

beforeEach(() => {
  captureError.mockClear();
});

describe('buildEventProcessor — AgentEvent.ERROR', () => {
  it('captures fatal LLM stream errors with provider/model/turn/status_code tags', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    const cause = Object.assign(new Error('rate limited'), { statusCode: 429 });
    async function* fakeLoop() {
      yield {
        type: AgentEvent.ERROR,
        error: 'rate limited',
        fatal: true,
        cause,
        provider: 'anthropic',
        model: 'claude-sonnet-4',
        turn: 3,
        statusCode: 429,
        contextError: false,
      };
      yield { type: AgentEvent.DONE, reason: 'error' };
    }

    const session = {
      sessionId: 'sess_abc',
      projectId: 'proj_xyz',
      abortController: new AbortController(),
    };
    const sent: Array<{ type: string; payload: unknown }> = [];
    await processAgentEvents(fakeLoop(), {
      session,
      sendAll: (type: string, payload: unknown) => sent.push({ type, payload }),
      actionLog: [],
    });

    expect(captureError).toHaveBeenCalledTimes(1);
    const [capturedErr, tags] = captureError.mock.calls[0];
    expect(capturedErr).toBe(cause);
    expect(tags).toMatchObject({
      session_id: 'sess_abc',
      project_id: 'proj_xyz',
      provider: 'anthropic',
      model: 'claude-sonnet-4',
      turn: 3,
      status_code: 429,
      context_error: false,
    });
    expect(sent.filter((event) => event.type === 'error')).toEqual([]);
  });

  it('does not capture non-fatal ERROR events', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    async function* fakeLoop() {
      yield { type: AgentEvent.ERROR, error: 'transient', fatal: false };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }

    await processAgentEvents(fakeLoop(), {
      session: { sessionId: 's', projectId: 'p', abortController: new AbortController() },
      sendAll: () => {},
      actionLog: [],
    });

    expect(captureError).not.toHaveBeenCalled();
  });
});

describe('toolHandlers — write_file', () => {
  it('captures internal write_file failures with tool_name + path tags', async () => {
    const { createToolHandlers } = await import('../agent/toolHandlers.js');
    const { FileStateCache } = await import('../agent/fileStateCache.js');
    // Use a real tempdir as root so path validation passes, then force a
    // write failure by pointing at a directory (EISDIR) — something the
    // agent could legitimately do and we want surfaced in Sentry.
    const fs = await import('fs/promises');
    const os = await import('os');
    const pathMod = await import('path');
    const tmpRoot = await fs.mkdtemp(pathMod.join(os.tmpdir(), 'sentry-writefile-'));
    const blockerPath = pathMod.join(tmpRoot, 'blocker');
    await fs.mkdir(blockerPath);
    const blockerStat = await fs.stat(blockerPath);
    const fileStateCache = new FileStateCache();
    fileStateCache.record({
      path: blockerPath,
      content: '',
      mtimeMs: blockerStat.mtimeMs,
      size: blockerStat.size,
      hasBOM: false,
      eol: '',
      isPartialView: false,
      storedAt: Date.now(),
    });

    try {
      const handlers = createToolHandlers(tmpRoot, {
        sessionId: 'sess_write',
        projectId: 'proj_write',
        fileStateCache,
      });

      const result = await handlers.write_file({
        path: 'blocker',
        content: 'x',
      });

      expect(result).toMatch(/^Error writing/);
      expect(captureError).toHaveBeenCalledTimes(1);
      const [, tags] = captureError.mock.calls[0];
      expect(tags).toMatchObject({
        tool_name: 'write_file',
        session_id: 'sess_write',
        project_id: 'proj_write',
        file_path: 'blocker',
      });
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
