import { describe, expect, it } from 'vitest';

import {
  postEditReminderKinds,
  steeringMessageSource,
  steeringProgress,
} from '../agent/steeringSources.js';
import { formatPreviewRuntimeSteering, formatUserSteering } from '../agent/steeringMessages.js';

describe('steering progress labels', () => {
  it('does not call post-edit TypeScript diagnostics preview runtime feedback', () => {
    const reminder = '[Diagnostics] tsc --noEmit reports 2 errors. Fix these in your next edit before claiming the build is done:\nsrc/App.tsx(4,7): error TS2322';
    const progress = steeringProgress({ source: 'post-edit', kinds: postEditReminderKinds(reminder) });
    expect(progress).toEqual({
      message: 'Fixing type errors found after the last edit',
      data: 'post-edit-diagnostics',
    });
    expect(progress.message).not.toMatch(/preview runtime/i);
  });

  it('names syntax errors and the starter-page reminder for what they are', () => {
    expect(steeringProgress({
      source: 'post-edit',
      kinds: postEditReminderKinds('[Diagnostics] JavaScript syntax check failed for 1 edited file.'),
    }).message).toBe('Fixing syntax errors found after the last edit');
    expect(steeringProgress({
      source: 'post-edit',
      kinds: postEditReminderKinds('[Live preview] A source edit landed, but src/App.tsx still renders the default React starter.'),
    }).message).toBe('Replacing the starter page so the live preview shows your app');
    // A tsc timeout found no errors; do not claim it did.
    expect(steeringProgress({
      source: 'post-edit',
      kinds: postEditReminderKinds('[Diagnostics] tsc --noEmit timed out before completing.'),
    }).message).toBe('Checking the last edit and fixing what it found');
  });

  it('keeps the runtime-feedback label for real preview errors from the queue', () => {
    const preview = { role: 'user', content: formatPreviewRuntimeSteering({ errors: [{ type: 'runtime', message: 'x is undefined' }] }) };
    expect(steeringMessageSource(preview)).toBe('preview-runtime');
    expect(steeringProgress({ source: 'queue', sources: ['preview-runtime'] })).toEqual({
      message: 'Preview runtime feedback reached the agent — steering the next fix',
      data: 'preview-runtime-steering',
    });
  });

  it('labels a user steering note as the user note', () => {
    const note = { role: 'user', content: formatUserSteering({ text: 'make the header blue' }) };
    expect(steeringMessageSource(note)).toBe('user');
    expect(steeringProgress({ source: 'queue', sources: ['user'] }).data).toBe('user-steering');
  });
});

describe('build event processor steering copy', () => {
  it('shows the post-edit label for a post-edit steering event', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    async function* fakeLoop() {
      yield { type: AgentEvent.STEERING_MESSAGES, turn: 3, count: 1, source: 'post-edit', kinds: ['type-errors'] };
      yield { type: AgentEvent.STEERING_MESSAGES, turn: 4, count: 1, source: 'queue', sources: ['preview-runtime'] };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }

    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    await processAgentEvents(fakeLoop(), {
      session: { sessionId: 's-steer', projectId: 'p', abortController: new AbortController(), _buildToolCallCount: 0 } as any,
      sendAll: (type: string, payload: Record<string, unknown>) => sent.push({ type, payload }),
      actionLog: [],
    });

    const labels = sent.filter((e) => e.type === 'progress').map((e) => e.payload.message);
    expect(labels).toEqual([
      'Fixing type errors found after the last edit',
      'Preview runtime feedback reached the agent — steering the next fix',
    ]);
  });
});
