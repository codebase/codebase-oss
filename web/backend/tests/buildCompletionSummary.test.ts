/**
 * The completion summary a build reports (status `summary`, chat message).
 * Follow-ups get a real sentence about what changed: the summarizer sees the
 * change that was asked for and the files this turn changed. The generic
 * "Updated N file(s)" line is only a fallback for when it is unavailable.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGlueBuildComplete, mockIsGlueAvailable } = vi.hoisted(() => ({
  mockGlueBuildComplete: vi.fn(),
  mockIsGlueAvailable: vi.fn(),
}));

vi.mock('../glue/glueClient.js', () => ({
  glueBuildComplete: (...args: unknown[]) => mockGlueBuildComplete(...args),
  isGlueAvailable: () => mockIsGlueAvailable(),
}));
vi.mock('../agent/sessionManager.js', () => ({ persistSession: vi.fn() }));
vi.mock('../agent/sessionLogShadowWriter.js', () => ({ shadowBuildLedger: vi.fn() }));

const { buildCompletionSummary } = await import('../agent/nativeStream/postBuildPersistence.js');

const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
const ALL_FILES = ['index.html', 'src/App.tsx', 'src/Header.tsx', 'AGENTS.md'].map((name) => ({ name }));

function followUpSession(extra: Record<string, unknown> = {}) {
  return {
    originalPrompt: 'Build a landing page',
    lastFollowUpPrompt: 'Make the header sticky',
    buildProgress: { filesCreated: ['src/Header.tsx'] },
    followUpHistory: [],
    ...extra,
  };
}

beforeEach(() => {
  mockGlueBuildComplete.mockReset();
  mockIsGlueAvailable.mockReset();
  mockIsGlueAvailable.mockReturnValue(true);
});

describe('buildCompletionSummary', () => {
  it('summarizes a follow-up from the requested change and the files it changed', async () => {
    mockGlueBuildComplete.mockResolvedValue('Done — the header now sticks to the top with a blur backdrop.');

    const summary = await buildCompletionSummary({
      session: followUpSession(), files: ALL_FILES, fileCount: 1, isFollowUp: true, log,
    });

    expect(summary).toBe('Done — the header now sticks to the top with a blur backdrop.');
    const [originalPrompt, fileList, isFollowUp, request] = mockGlueBuildComplete.mock.calls[0];
    expect(originalPrompt).toBe('Build a landing page');
    expect(fileList).toBe('src/Header.tsx');
    expect(isFollowUp).toBe(true);
    expect(request).toBe('Make the header sticky');
  });

  it('summarizes a first build from every project file', async () => {
    mockGlueBuildComplete.mockResolvedValue('All yours — the landing page is live.');

    await buildCompletionSummary({
      session: { originalPrompt: 'Build a landing page', buildProgress: { filesCreated: ['index.html'] } },
      files: ALL_FILES, fileCount: 3, isFollowUp: false, log,
    });

    expect(mockGlueBuildComplete.mock.calls[0][1]).toBe('index.html, src/App.tsx, src/Header.tsx');
  });

  it('asks again once when the summarizer returns nothing', async () => {
    mockGlueBuildComplete.mockResolvedValueOnce('   ').mockResolvedValueOnce('Made the header sticky.');

    const summary = await buildCompletionSummary({
      session: followUpSession(), files: ALL_FILES, fileCount: 1, isFollowUp: true, log,
    });

    expect(summary).toBe('Made the header sticky.');
    expect(mockGlueBuildComplete).toHaveBeenCalledTimes(2);
  });

  it('falls back to the generic line only when the summarizer is unavailable or fails', async () => {
    mockIsGlueAvailable.mockReturnValue(false);
    expect(await buildCompletionSummary({
      session: followUpSession(), files: ALL_FILES, fileCount: 1, isFollowUp: true, log,
    })).toBe('Updated 1 file(s)');

    mockIsGlueAvailable.mockReturnValue(true);
    mockGlueBuildComplete.mockRejectedValue(new Error('glue down'));
    expect(await buildCompletionSummary({
      session: followUpSession(), files: ALL_FILES, fileCount: 1, isFollowUp: true, log,
    })).toBe('Updated 1 file(s)');
  });
});
