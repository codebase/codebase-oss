import { describe, expect, it } from 'vitest';
import en from '@/i18n/messages/en.json';
import {
  buildFailureCopy,
  buildFailureDetail,
  buildFailureKind,
  buildFailureLogText,
  lastUserPrompt,
  promptAfterFailure,
} from './buildFailureCopy';

const failureMessages = (en as unknown as { workspace: { easy: { failure: Record<string, { title?: string; body?: string }> } } })
  .workspace.easy.failure;

describe('buildFailureKind', () => {
  it('maps each backend stop cause to its own explanation', () => {
    expect(buildFailureKind('aborted', 'user-cancelled')).toBe('user-cancelled');
    expect(buildFailureKind('aborted', 'idle-timeout')).toBe('idle-timeout');
    expect(buildFailureKind('aborted', 'build-timeout')).toBe('build-timeout');
    expect(buildFailureKind('aborted', 'budget-exceeded')).toBe('budget-exceeded');
    expect(buildFailureKind('aborted', 'build-deadline')).toBe('build-deadline');
    expect(buildFailureKind('failed', 'question-generation-failed')).toBe('question-generation-failed');
    expect(buildFailureKind('aborted', 'auth_required')).toBe('auth-required');
    expect(buildFailureKind('failed', 'credit_limit')).toBe('credit-limit');
    expect(buildFailureKind('failed', 'billing_unavailable')).toBe('billing-unavailable');
    expect(buildFailureKind('aborted', 'key-budget-exhausted')).toBe('key-budget-exhausted');
  });

  it('falls back to the outcome when there is no cause', () => {
    expect(buildFailureKind('qa-failed', null)).toBe('qa-failed');
    expect(buildFailureKind('rolled-back', null)).toBe('rolled-back');
    expect(buildFailureKind('failed', null)).toBe('generic');
    expect(buildFailureKind('aborted', 'some-new-cause')).toBe('generic');
  });
});

describe('buildFailureCopy', () => {
  it('has a title and body in the English bundle for every kind', () => {
    const kinds = [
      'user-cancelled', 'idle-timeout', 'build-timeout', 'build-deadline',
      'budget-exceeded', 'fallback-budget-exceeded', 'key-budget-exhausted',
      'question-generation-failed', 'auth-required', 'credit-limit',
      'billing-unavailable', 'build-rejected', 'qa-failed', 'rolled-back', 'generic',
    ];
    for (const kind of kinds) {
      expect(failureMessages[kind]?.title, kind).toBeTruthy();
      expect(failureMessages[kind]?.body, kind).toBeTruthy();
    }
  });

  it('offers sign-in, not retry, when the gate wants an account', () => {
    expect(buildFailureCopy('aborted', 'auth_required')).toMatchObject({ primary: 'sign-in', offerSupport: false });
  });

  it('offers credits, not retry, when the balance ran out', () => {
    expect(buildFailureCopy('failed', 'credit_limit')).toMatchObject({ primary: 'add-credits', offerSupport: false });
  });

  it('retries and offers logs and support when something broke', () => {
    expect(buildFailureCopy('aborted', 'build-timeout')).toMatchObject({
      kind: 'build-timeout',
      titleKey: 'build-timeout.title',
      bodyKey: 'build-timeout.body',
      primary: 'retry',
      offerSupport: true,
    });
  });

  it('says a deadline stop kept the work, and offers retry', () => {
    const copy = buildFailureCopy('aborted', 'build-deadline', 'The build reached its 20 minute limit.');
    expect(copy).toMatchObject({ kind: 'build-deadline', primary: 'retry' });
    expect(failureMessages[copy.kind]?.body).toBe('This build hit the 20-minute limit. We kept what was built.');
    expect(buildFailureDetail('The build reached its 20 minute limit.')).toBeNull();
  });

  it('tells the backup model cost limit apart from the safety cap', () => {
    const fallback = buildFailureCopy('aborted', 'budget-exceeded',
      'Stopped: our main AI provider was unavailable, and the backup provider reached its $0.75 spend limit for this build.');
    expect(fallback).toMatchObject({ kind: 'fallback-budget-exceeded', primary: 'retry' });
    expect(failureMessages[fallback.kind]?.body).toMatch(/backup model reached its cost limit/);
    expect(buildFailureCopy('aborted', 'budget-exceeded', 'Build cost exceeded the $5.00 safety cap.').kind).toBe('budget-exceeded');
  });

  it('says a refused build never started, without sending the user to support', () => {
    expect(buildFailureCopy('aborted', 'build_rejected')).toMatchObject({
      kind: 'build-rejected',
      primary: 'retry',
      offerSupport: false,
    });
    expect(failureMessages['build-rejected']?.body).toMatch(/not started/);
    expect((failureMessages.actions as unknown as Record<string, string>).viewRunningBuild).toBe('View running build');
  });

  it('points an API-key build that hit its owner-set limit at the key settings, not support', () => {
    const copy = buildFailureCopy('aborted', 'key-budget-exhausted',
      'Stopped: this API key reached the 500-credit spending limit its account owner set.');
    expect(copy).toMatchObject({ kind: 'key-budget-exhausted', primary: 'retry', offerSupport: false });
    expect(failureMessages[copy.kind]?.title).toMatch(/API key/);
    expect(failureMessages[copy.kind]?.body).toMatch(/Settings → API keys/);
    expect(failureMessages[copy.kind]?.body).toMatch(/files written so far are kept/);
  });

  it('does not send a user who pressed Stop to support', () => {
    expect(buildFailureCopy('aborted', 'user-cancelled')).toMatchObject({ primary: 'retry', offerSupport: false });
  });
});

describe('buildFailureDetail', () => {
  it('shows a specific backend sentence and hides generic restatements', () => {
    expect(buildFailureDetail('Your first build was free. Sign in to keep building.')).toBe('Your first build was free. Sign in to keep building.');
    expect(buildFailureDetail('Build stopped after hitting the build timeout.')).toBeNull();
    expect(buildFailureDetail('  ')).toBeNull();
    expect(buildFailureDetail(null)).toBeNull();
  });
});

describe('promptAfterFailure', () => {
  it('puts the last prompt back into an empty bar', () => {
    expect(promptAfterFailure('', 'a todo app with tags')).toBe('a todo app with tags');
    expect(promptAfterFailure('   ', 'a todo app with tags')).toBe('a todo app with tags');
  });

  it('never overwrites what the user has started typing', () => {
    expect(promptAfterFailure('something else', 'a todo app')).toBe('something else');
  });

  it('leaves the bar alone when nothing was submitted', () => {
    expect(promptAfterFailure('', null)).toBe('');
  });

  it('recovers a refused prompt from the restored transcript after reload', () => {
    expect(lastUserPrompt([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'done' },
      { role: 'user', content: 'Build a coffee roaster storefront' },
      { role: 'assistant', content: 'You already have a build running.' },
    ])).toBe('Build a coffee roaster storefront');
    expect(lastUserPrompt([])).toBeNull();
  });
});

describe('buildFailureLogText', () => {
  it('writes the cause and a plain-text log without terminal colours', () => {
    const text = buildFailureLogText('build-timeout', 'stopped', [
      { time: '10:00', type: 'error', status: 'fail', text: '\u001b[31mnpm ERR!\u001b[0m', detail: 'exit 1' },
    ]);
    expect(text).toContain('stopCause: build-timeout');
    expect(text).toContain('[10:00] error:fail npm ERR! exit 1');
    expect(text).not.toContain('\u001b');
  });
});
