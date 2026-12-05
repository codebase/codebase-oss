import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REVIEW_PATCH_COMMIT_MESSAGE,
  runAdvisoryReview,
  scheduleAdvisoryReview,
  takeAdvisoryReview,
  // @ts-expect-error — plain JS module
} from '../agent/nativeStream/advisoryReview.js';
// @ts-expect-error — plain JS module
import { buildReviewQualityNotes, mergeQualityNotes } from '../agent/build/qualityNotes.js';

function makeOps(overrides: Record<string, unknown> = {}) {
  return {
    review: vi.fn().mockResolvedValue({ verdict: 'PASS', issues: 'none', raw: 'VERDICT: PASS', metrics: { turns: 2 } }),
    captureBaseline: vi.fn().mockResolvedValue({ head: 'abc' }),
    restoreBaseline: vi.fn().mockResolvedValue({ restored: true }),
    captureTree: vi.fn().mockResolvedValue(new Map()),
    findChanges: vi.fn().mockResolvedValue([]),
    runFixLoop: vi.fn().mockResolvedValue({ fileCount: 0 }),
    verify: vi.fn().mockResolvedValue({ ok: true }),
    commit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function run(ops: ReturnType<typeof makeOps>, session: Record<string, unknown> = { sessionId: 's' }, signal?: AbortSignal) {
  const sendAll = vi.fn();
  const log = { info: vi.fn(), warn: vi.fn() };
  const result = runAdvisoryReview({ session, projectId: 'p', sendAll, log, signal, ops });
  return { result, sendAll, log, session };
}

const failing = { verdict: 'FAIL', issues: '- The submit button has no onClick (src/App.tsx)\n- Totals never update', raw: '...', metrics: { turns: 3 } };

describe('advisory review registry', () => {
  it('hands the scheduled review to the tail exactly once', () => {
    const session = {};
    const ops = makeOps();
    scheduleAdvisoryReview(session, ops);
    expect(takeAdvisoryReview(session)).toBe(ops);
    expect(takeAdvisoryReview(session)).toBeNull();
    expect(takeAdvisoryReview(null)).toBeNull();
  });
});

describe('runAdvisoryReview', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reports a pass as a background step and touches nothing', async () => {
    const ops = makeOps();
    const { result, sendAll } = run(ops);
    await expect(result).resolves.toEqual({ verdict: 'PASS', outcome: 'passed' });
    expect(sendAll).toHaveBeenCalledWith('quality-pass', expect.objectContaining({ step: 'review', background: true, verdict: 'PASS' }));
    expect(ops.runFixLoop).not.toHaveBeenCalled();
    expect(sendAll).not.toHaveBeenCalledWith('progress', expect.anything());
    expect(sendAll).not.toHaveBeenCalledWith('quality-notes', expect.anything());
  });

  it('applies one verified patch commit and reloads the preview', async () => {
    const ops = makeOps({
      review: vi.fn().mockResolvedValue(failing),
      runFixLoop: vi.fn().mockResolvedValue({ fileCount: 1 }),
      findChanges: vi.fn().mockResolvedValue(['src/App.tsx']),
    });
    const { result, sendAll } = run(ops);
    await expect(result).resolves.toEqual({ verdict: 'FAIL', outcome: 'patched', files: ['src/App.tsx'] });
    expect(ops.runFixLoop).toHaveBeenCalledWith(expect.objectContaining({ issues: failing.issues }));
    expect(ops.verify).toHaveBeenCalledTimes(1);
    expect(ops.commit).toHaveBeenCalledWith(REVIEW_PATCH_COMMIT_MESSAGE);
    expect(ops.restoreBaseline).not.toHaveBeenCalled();
    expect(sendAll).toHaveBeenCalledWith('preview-reload', { projectId: 'p', reason: 'review-patch', files: ['src/App.tsx'] });
    expect(sendAll).not.toHaveBeenCalledWith('quality-notes', expect.anything());
  });

  it('reverts a fix that does not build and leaves the findings as notes', async () => {
    const ops = makeOps({
      review: vi.fn().mockResolvedValue(failing),
      runFixLoop: vi.fn().mockResolvedValue({ fileCount: 1 }),
      findChanges: vi.fn().mockResolvedValue(['src/App.tsx']),
      verify: vi.fn().mockResolvedValue({ ok: false, error: 'tsc: Property x does not exist' }),
    });
    const { result, sendAll, session } = run(ops);
    await expect(result).resolves.toMatchObject({ verdict: 'FAIL', outcome: 'notes', notes: true });
    expect(ops.restoreBaseline).toHaveBeenCalledWith({ head: 'abc' });
    expect(ops.commit).not.toHaveBeenCalled();
    expect(sendAll).not.toHaveBeenCalledWith('preview-reload', expect.anything());
    const notes = (session as { qualityNotes: { primary: Array<{ code: string; title: string }> } }).qualityNotes;
    expect(notes.primary.map((n) => n.code)).toEqual(['review-finding', 'review-finding']);
    expect(sendAll).toHaveBeenCalledWith('quality-notes', notes);
  });

  it('publishes notes when the fix pass changes nothing', async () => {
    const ops = makeOps({ review: vi.fn().mockResolvedValue(failing), runFixLoop: vi.fn().mockResolvedValue({ fileCount: 0 }) });
    const { result, sendAll } = run(ops);
    await expect(result).resolves.toMatchObject({ outcome: 'notes' });
    expect(ops.restoreBaseline).not.toHaveBeenCalled();
    expect(sendAll).toHaveBeenCalledWith('quality-notes', expect.objectContaining({
      headline: 'Your app is ready. An independent review found a few things to check',
    }));
  });

  it('puts the tree back and stays silent when the next build aborts it mid-fix', async () => {
    const controller = new AbortController();
    const ops = makeOps({
      review: vi.fn().mockResolvedValue(failing),
      runFixLoop: vi.fn(async () => { controller.abort(); return { fileCount: 1 }; }),
      findChanges: vi.fn().mockResolvedValue(['src/App.tsx']),
    });
    const { result, sendAll } = run(ops, { sessionId: 's' }, controller.signal);
    await expect(result).resolves.toEqual({ verdict: 'FAIL', outcome: 'aborted' });
    expect(ops.restoreBaseline).toHaveBeenCalledTimes(1);
    expect(ops.verify).not.toHaveBeenCalled();
    expect(sendAll).not.toHaveBeenCalledWith('quality-notes', expect.anything());
  });

  it('skips quietly when the reviewer could not run', async () => {
    const ops = makeOps({ review: vi.fn().mockResolvedValue(null) });
    const { result } = run(ops);
    await expect(result).resolves.toEqual({ verdict: null, outcome: 'skipped' });
    expect(ops.captureBaseline).not.toHaveBeenCalled();
  });
});

describe('review quality notes', () => {
  it('turns the ISSUES bullets into high-confidence notes with the line as evidence', () => {
    const notes = buildReviewQualityNotes(failing);
    expect(notes.primary).toHaveLength(2);
    expect(notes.primary[0]).toMatchObject({
      id: 'note-review-1',
      code: 'review-finding',
      confidence: 'high',
      title: 'The submit button has no onClick (src/App.tsx)',
      evidence: 'The submit button has no onClick (src/App.tsx)',
    });
    expect(buildReviewQualityNotes({ issues: '- none' })).toBeNull();
    expect(buildReviewQualityNotes({ issues: '' })).toBeNull();
  });

  it('merges under the existing headline and keeps three primary notes', () => {
    const existing = {
      version: 1, headline: 'Your app is ready, with a few things still to fix',
      primary: [{ id: 'note-link-error', code: 'browser-link-error' }, { id: 'note-a11y-error', code: 'browser-a11y-error' }],
      more: [{ id: 'note-seo-error', code: 'browser-seo-error' }],
    };
    const merged = mergeQualityNotes(existing, buildReviewQualityNotes(failing));
    expect(merged.headline).toBe(existing.headline);
    expect(merged.primary.map((n: { id: string }) => n.id)).toEqual(['note-link-error', 'note-a11y-error', 'note-review-1']);
    expect(merged.more.map((n: { id: string }) => n.id)).toEqual(['note-review-2', 'note-seo-error']);
    expect(mergeQualityNotes(null, null)).toBeNull();
    expect(mergeQualityNotes(existing, null)).toBe(existing);
  });
});
