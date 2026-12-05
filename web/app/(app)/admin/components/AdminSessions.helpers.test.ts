import { describe, it, expect } from 'vitest';
import {
  fmtDuration,
  sessionVerdict,
  stageLabel,
  toneForLogKind,
} from './AdminSessions.helpers';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

describe('sessionVerdict', () => {
  it('calls a completed build completed regardless of its state field', () => {
    expect(
      sessionVerdict({ state: 'running', buildCompleted: true, lastActivity: NOW - 99 * MIN }, NOW),
    ).toEqual({ label: 'completed', tone: 'positive' });
  });

  it('separates a live build from a wedged one by idle time', () => {
    expect(
      sessionVerdict({ state: 'running', buildCompleted: false, lastActivity: NOW - 5 * MIN }, NOW)
        .label,
    ).toBe('running');
    expect(
      sessionVerdict({ state: 'running', buildCompleted: false, lastActivity: NOW - 61 * MIN }, NOW),
    ).toEqual({ label: 'stalled', tone: 'danger' });
  });

  it('surfaces sessions blocked on the user as warning, not failure', () => {
    expect(
      sessionVerdict(
        { state: 'waiting_answer', buildCompleted: false, lastActivity: NOW - 99 * MIN },
        NOW,
      ),
    ).toEqual({ label: 'awaiting user', tone: 'warning' });
  });
});

describe('stageLabel', () => {
  it('names the numeric build stages and degrades gracefully', () => {
    expect(stageLabel(0)).toBe('idle');
    expect(stageLabel(2)).toBe('generating');
    expect(stageLabel(4)).toBe('complete');
    expect(stageLabel(null)).toBe('unknown');
    expect(stageLabel(9)).toBe('stage 9');
  });
});

describe('toneForLogKind', () => {
  it('maps log kinds to the severity an operator scans for', () => {
    expect(toneForLogKind('error')).toBe('danger');
    expect(toneForLogKind('governor')).toBe('warning');
    expect(toneForLogKind('phase-start')).toBe('info');
    expect(toneForLogKind('step')).toBe('neutral');
  });
});

describe('fmtDuration', () => {
  it('scales units so a slow call is obvious at a glance', () => {
    expect(fmtDuration(null)).toBe('—');
    expect(fmtDuration(250)).toBe('250ms');
    expect(fmtDuration(1500)).toBe('1.5s');
    expect(fmtDuration(90_000)).toBe('1.5m');
  });
});
