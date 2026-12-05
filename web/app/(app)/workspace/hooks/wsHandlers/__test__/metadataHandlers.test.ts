/**
 * Unit tests for wsHandlers/metadataHandlers.ts handleError.
 * Focused on the auth_required branch: every WS auth_required opens the
 * AuthModal with copy matching the gate's reason, because the one workspace
 * has no chat transcript to carry the message.
 */
import type { Mock } from 'vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { createMockContext } from './mockContext';
import { notifications } from '@mantine/notifications';
import {
  authModalReasonFor,
  handleAttachmentAssetsReady,
  handleCreditsUpdated,
  handleError,
  handleModelRouting,
  handlePermissionDenied,
  handleQualityNotes,
  handleRepairStarted,
} from '../metadataHandlers';
import { FIRST_QUESTION_FAILURE_MESSAGE } from '../../../components/workspaceFailureRecovery';

vi.mock('@mantine/notifications', () => ({
  notifications: { show: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

it.each([165, 0])('reconciles the displayed build cost to the actual %i-credit debit', (creditsCharged) => {
  const ctx = createMockContext();
  handleCreditsUpdated({ creditsCharged, creditsRemaining: 1000 }, ctx);
  expect(ctx.setBuildCreditsSpent).toHaveBeenCalledWith(creditsCharged);
});

it('does not replace an estimate with zero when settlement is unconfirmed', () => {
  const ctx = createMockContext();
  handleCreditsUpdated({ settlementPending: true, creditsRemaining: 900 }, ctx);
  expect(ctx.setBuildCreditsSpent).not.toHaveBeenCalled();
  expect(ctx.setCreditBalance).toHaveBeenCalled();
  expect(ctx.addLog).toHaveBeenCalledWith('info', expect.stringContaining('still being confirmed'));
});

describe('handleError — credit_limit and billing_unavailable (launch T1.1)', () => {
  it('opens the credit-blocked modal AND leaves an actionable stop reason for surfaces without the modal', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'credit_limit', message: 'No any-model turns remaining. Use a cheaper model or upgrade.' }, ctx);
    expect(ctx.setCreditBlockedReason).toHaveBeenCalledWith('No any-model turns remaining. Use a cheaper model or upgrade.');
    expect(ctx.setShowCreditBlockedModal).toHaveBeenCalledWith(true);
    expect(ctx.setStopCause).toHaveBeenCalledWith('credit_limit');
    // Easy Mode's stopped state prints stopMessage; it used to read
    // "The build stopped before it finished." with no path forward.
    expect(ctx.setStopMessage).toHaveBeenCalledWith(
      'No any-model turns remaining. Use a cheaper model or upgrade. Manage your plan and credits in Settings → Billing.',
    );
  });

  it('gives billing outages their own stop reason instead of a generic failure', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'billing_unavailable', message: 'Billing is temporarily unavailable. Please try again in a moment — you have not been charged.' }, ctx);
    expect(ctx.setShowCreditBlockedModal).not.toHaveBeenCalled();
    expect(ctx.setStopCause).toHaveBeenCalledWith('billing_unavailable');
    expect(ctx.setStopMessage).toHaveBeenCalledWith('Billing is temporarily unavailable. Please try again in a moment — you have not been charged.');
  });
});

describe('handleError — auth_required (WS)', () => {
  it('opens the AuthModal with generic copy on an auth_required without a known reason', () => {
    const setAuthModalReason = vi.fn();
    const ctx = createMockContext({ setAuthModalReason });
    handleError({ errorType: 'auth_required', message: 'sign in to keep building' }, ctx);
    expect(setAuthModalReason).toHaveBeenCalledWith('generic');
    expect(ctx.setShowAuthModal).toHaveBeenCalledWith(true);
  });

  it('opens the AuthModal with the failed-attempts copy for repeated anonymous failures', () => {
    const setAuthModalReason = vi.fn();
    const ctx = createMockContext({ setAuthModalReason });
    handleError({ errorType: 'auth_required', reason: 'too-many-failures', message: 'Too many failed attempts.' }, ctx);
    expect(setAuthModalReason).toHaveBeenCalledWith('too-many-failures');
    expect(ctx.setShowAuthModal).toHaveBeenCalledWith(true);
  });

  it('maps unknown or missing reasons to the generic copy', () => {
    expect(authModalReasonFor(undefined)).toBe('generic');
    expect(authModalReasonFor('something-new')).toBe('generic');
    expect(authModalReasonFor('first-build-consumed')).toBe('first-build-consumed');
  });

  it('opens the AuthModal with matching copy when the free build has been used (B6)', () => {
    const setAuthModalReason = vi.fn();
    const ctx = createMockContext({ setAuthModalReason });
    handleError({ errorType: 'auth_required', reason: 'first-build-consumed', message: 'Your first build was free.' }, ctx);
    expect(setAuthModalReason).toHaveBeenCalledWith('first-build-consumed');
    expect(ctx.setShowAuthModal).toHaveBeenCalledWith(true);
    expect(ctx.setStopMessage).toHaveBeenCalledWith('Your first build was free.');
  });

  it('logs the message and clears generating state on auth_required', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'auth_required', message: 'sign in to keep building' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'sign in to keep building');
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('');
  });

  it('falls back to a default message when none is provided', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'auth_required' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Sign in to keep building.');
  });

  it('replaces the optimistic assistant placeholder with the auth message', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'auth_required', message: 'sign in to keep building' }, ctx);

    const updater = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    const next = updater([
      { id: 'user-1', role: 'user', content: 'build something', timestamp: '2026-06-16T00:00:00.000Z' },
      { id: 'assistant-1', role: 'assistant', content: '', timestamp: '2026-06-16T00:00:01.000Z' },
    ]);

    expect(next).toEqual([
      { id: 'user-1', role: 'user', content: 'build something', timestamp: '2026-06-16T00:00:00.000Z' },
      { id: 'assistant-1', role: 'assistant', content: 'sign in to keep building', timestamp: '2026-06-16T00:00:01.000Z' },
    ]);
  });

  it('marks auth_required as an aborted build with a useful inline reason', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'auth_required', message: 'Sign in to keep building.' }, ctx);
    expect(ctx.setStopCause).toHaveBeenCalledWith('auth_required');
    expect(ctx.setStopMessage).toHaveBeenCalledWith('Sign in to keep building.');
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('aborted');
  });
});

describe('handleError — credit_limit (unchanged)', () => {
  it('opens the credit-blocked modal with the provided reason', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'credit_limit', message: 'no credits' }, ctx);
    expect(ctx.setCreditBlockedReason).toHaveBeenCalledWith('no credits');
    expect(ctx.setShowCreditBlockedModal).toHaveBeenCalledWith(true);
  });

  it('still logs the error and marks the build as failed', () => {
    const ctx = createMockContext();
    handleError({ errorType: 'credit_limit', message: 'no credits' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('error', 'no credits');
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
  });
});

describe('handleError — question_generation_failed', () => {
  it('surfaces a visible failure state and toast for the first-question path', () => {
    const ctx = createMockContext();
    handleError({
      errorType: 'question_generation_failed',
      message: 'Could not generate the first workspace question.',
      detail: 'organization_delinquent',
    }, ctx);

    expect(ctx.addLog).toHaveBeenCalledWith(
      'error',
      'Could not generate the first workspace question.',
      'organization_delinquent',
    );
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('');
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
    expect(ctx.setStopCause).toHaveBeenCalledWith('question-generation-failed');
    expect(ctx.setStopMessage).toHaveBeenCalledWith('Could not generate the first workspace question.');
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Question generation failed',
      message: 'Could not generate the first workspace question.',
      color: 'red',
    }));
  });
});

describe('handleError — generic error path', () => {
  it('logs and marks failed for unknown errorTypes', () => {
    const ctx = createMockContext();
    handleError({ message: 'something exploded' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('error', 'something exploded');
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
  });

  it('replaces the empty assistant placeholder for pre-Q1 question-generation failures', () => {
    const ctx = createMockContext();

    handleError({ message: 'Failed to generate question: API returned 530' }, ctx);

    const updateMessages = (ctx.setMessages as unknown as Mock).mock.calls[0]?.[0];
    expect(typeof updateMessages).toBe('function');
    expect(updateMessages([
      {
        id: 'user-1',
        role: 'user',
        content: 'Build me a kanban board',
        timestamp: '2026-06-16T10:12:38.000Z',
      },
      {
        id: 'assistant-1',
        role: 'assistant',
        content: '',
        timestamp: '2026-06-16T10:12:38.100Z',
      },
    ])).toEqual([
      {
        id: 'user-1',
        role: 'user',
        content: 'Build me a kanban board',
        timestamp: '2026-06-16T10:12:38.000Z',
      },
      {
        id: 'assistant-1',
        role: 'assistant',
        content: FIRST_QUESTION_FAILURE_MESSAGE,
        timestamp: '2026-06-16T10:12:38.100Z',
      },
    ]);
  });

  it('leaves chat messages untouched when the last assistant message is not the empty pre-Q1 placeholder', () => {
    const ctx = createMockContext();

    handleError({ message: 'Failed to generate question: API returned 530' }, ctx);

    const updateMessages = (ctx.setMessages as unknown as Mock).mock.calls[0]?.[0];
    expect(typeof updateMessages).toBe('function');
    const existing = [
      {
        id: 'question-1',
        role: 'assistant',
        content: '{"type":"interactive-questions","data":{"questions":[]}}',
        timestamp: '2026-06-16T10:12:38.100Z',
      },
    ];
    expect(updateMessages(existing)).toEqual(existing);
  });

  it('appends an assistant error message when there is no placeholder to fill', () => {
    const ctx = createMockContext();
    handleError({ message: 'something exploded' }, ctx);

    const updater = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    const next = updater([
      { id: 'user-1', role: 'user', content: 'build something', timestamp: '2026-06-16T00:00:00.000Z' },
    ]);

    expect(next).toHaveLength(2);
    expect(next[1]).toEqual(expect.objectContaining({
      role: 'assistant',
      content: 'something exploded',
    }));
  });
});

describe('handlePermissionDenied', () => {
  it('clears optimistic plan-import build state and marks the build failed', () => {
    const ctx = createMockContext();
    handlePermissionDenied({ action: 'import-plan', reason: 'Role viewer cannot send import-plan' }, ctx);

    expect(ctx.addLog).toHaveBeenCalledWith('error', 'Role viewer cannot send import-plan');
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('');
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Action not allowed',
      message: 'Role viewer cannot send import-plan',
      color: 'red',
    }));
  });

  it('does not fail the current build for non-build permission denials', () => {
    const ctx = createMockContext();
    handlePermissionDenied({ action: 'typing', reason: 'Role viewer cannot send typing' }, ctx);

    expect(ctx.addLog).toHaveBeenCalledWith('error', 'Role viewer cannot send typing');
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
    expect(ctx.setBuildOutcome).not.toHaveBeenCalled();
  });
});

describe('handleAttachmentAssetsReady', () => {
  it('confirms one prepared project image without exposing its path', () => {
    const ctx = createMockContext();

    handleAttachmentAssetsReady({
      assets: [{
        sourceName: 'private-photo.png',
        projectPath: 'public/codebase-uploads/private-photo-a1.webp',
      }],
    }, ctx);

    expect(notifications.show).toHaveBeenCalledWith({
      title: 'Image ready',
      message: 'The uploaded image is ready inside this project.',
      color: 'teal',
      autoClose: 3500,
    });
    expect(JSON.stringify((notifications.show as ReturnType<typeof vi.fn>).mock.calls[0])).not.toContain('private-photo');
  });

  it('ignores malformed empty asset notifications', () => {
    const ctx = createMockContext();
    handleAttachmentAssetsReady({ assets: [] }, ctx);
    expect(notifications.show).not.toHaveBeenCalled();
  });
});

describe('handleRepairStarted', () => {
  it('shows the actual one-pass Pro repair without internal attempt accounting', () => {
    const ctx = createMockContext();

    handleRepairStarted({
      attempt: 1,
      maxAttempts: 2,
      issues: ['Next client boundary', 'mobile overflow'],
      repairKind: 'model',
      repairModel: 'deepseek-v4-pro',
    }, ctx);

    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith(
      'DeepSeek V4 Pro is repairing 2 issues...',
    );
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'DeepSeek V4 Pro repair started');
    expect(ctx.setCurrentProgressStep).not.toHaveBeenCalledWith(expect.stringContaining('1/2'));
  });

  it('labels deterministic cleanup as a platform fix', () => {
    const ctx = createMockContext();

    handleRepairStarted({
      attempt: 1,
      maxAttempts: 2,
      issues: ['known scaffold artifact'],
      repairKind: 'deterministic',
    }, ctx);

    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith(
      'Applying a targeted platform fix for 1 issue...',
    );
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Targeted platform fix started');
  });
});
