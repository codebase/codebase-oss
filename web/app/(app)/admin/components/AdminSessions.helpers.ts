import type { Tone } from './AdminOps';

const STAGE_LABEL = ['idle', 'scaffolding', 'generating', 'validating', 'complete'];

export function stageLabel(stage: number | null): string {
  if (stage === null || stage === undefined) return 'unknown';
  return STAGE_LABEL[stage] ?? `stage ${stage}`;
}

/**
 * What a support engineer needs off a session row at a glance: is it done, is
 * it working, or is it wedged. A session in `running` that has not moved for
 * over an hour is the interesting case — it looks alive and isn't.
 */
export function sessionVerdict(
  session: { state: string; buildCompleted: boolean; lastActivity: number },
  now = Date.now(),
): { label: string; tone: Tone } {
  const idleMs = now - session.lastActivity;
  if (session.buildCompleted) return { label: 'completed', tone: 'positive' };
  if (session.state === 'running') {
    return idleMs > 60 * 60_000
      ? { label: 'stalled', tone: 'danger' }
      : { label: 'running', tone: 'info' };
  }
  if (session.state === 'waiting_answer') return { label: 'awaiting user', tone: 'warning' };
  return { label: session.state || 'idle', tone: 'neutral' };
}

export function toneForLogKind(kind: string): Tone {
  if (kind === 'error') return 'danger';
  if (kind === 'governor') return 'warning';
  if (kind === 'phase-start') return 'info';
  return 'neutral';
}

export function fmtDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60_000).toFixed(1)}m`;
}
