import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';

const mocks = vi.hoisted(() => ({
  convexMutation: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: mocks.convexMutation,
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ warn: vi.fn() }),
}));

import {
  shadowBuildLedger,
  shadowChatMessage,
  shadowToolExecution,
} from '../agent/sessionLogShadowWriter.js';

beforeEach(() => {
  mocks.convexMutation.mockReset();
  mocks.convexMutation.mockResolvedValue(null);
});

describe('session log shadow writer', () => {
  it('persists all shadow rows through internal Convex refs', async () => {
    const session = { sessionId: 'session-1' };

    shadowBuildLedger(session, {
      model: 'test-model',
      fileCount: 2,
      filesChanged: ['src/App.tsx'],
      timestamp: '2026-07-23T18:00:00.000Z',
    });
    shadowToolExecution(session, {
      toolName: 'write_file',
      input: { path: 'src/App.tsx' },
      output: 'ok',
      success: true,
    });
    shadowChatMessage(session, {
      role: 'assistant',
      content: 'Build complete',
    });

    await vi.waitFor(() => {
      expect(mocks.convexMutation).toHaveBeenCalledTimes(3);
    });

    const names = mocks.convexMutation.mock.calls.map(([ref]) => getFunctionName(ref)).sort();
    expect(names).toEqual([
      'sessionLogs:appendBuildLog',
      'sessionLogs:appendChatMessage',
      'sessionLogs:appendToolExecution',
    ]);
  });
});
