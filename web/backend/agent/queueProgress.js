function formatElapsed(waitedMs) {
  const totalSeconds = Math.max(0, Math.floor(Number(waitedMs) / 1000) || 0);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}m ${seconds}s`;
}

export function providerWaitProgress(snapshot = {}) {
  const waitedMs = Math.max(0, Number(snapshot.waitedMs) || 0);
  const buildsAhead = Math.max(0, Number(snapshot.buildsAhead) || 0);
  const position = Math.max(1, Number(snapshot.position) || buildsAhead + 1);
  const queueDepth = Math.max(position, Number(snapshot.queueDepth) || position);
  const aheadLabel = `${buildsAhead} build${buildsAhead === 1 ? '' : 's'} ahead`;
  const prefix = waitedMs >= 1_000
    ? `Still waiting for an available model slot - ${formatElapsed(waitedMs)} elapsed`
    : 'Waiting for an available model slot';

  return {
    message: `${prefix} - ${aheadLabel}`,
    data: 'Model capacity',
    queueKind: 'provider',
    queueWaitMs: waitedMs,
    buildsAhead,
    position,
    queueDepth,
    queued: true,
  };
}
