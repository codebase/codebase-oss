let draining = false;
let startedAt = null;
/** @type {Set<(state: { draining: boolean, startedAt: number|null }) => void>} */
const listeners = new Set();

/**
 * Observe drain transitions. The build worker uses this to stop pulling
 * waiting jobs while a deploy drains, instead of pulling them only to have
 * runBuildTurn reject them. Returns an unsubscribe function.
 */
export function onBuildDrainChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  const state = getBuildDrainState();
  for (const listener of [...listeners]) {
    try { listener(state); } catch { /* a listener must not break drain control */ }
  }
}

export class BuildDrainingError extends Error {
  constructor() {
    super('A deployment is finishing active builds. Retry in a moment.');
    this.name = 'BuildDrainingError';
    this.code = 'builds_draining';
    this.statusCode = 503;
    this.retryAfterSeconds = 30;
  }
}

export function beginBuildDrain() {
  if (!draining) {
    draining = true;
    startedAt = Date.now();
    notify();
  }
  return getBuildDrainState();
}

export function endBuildDrain() {
  const wasDraining = draining;
  draining = false;
  startedAt = null;
  if (wasDraining) notify();
  return getBuildDrainState();
}

export function getBuildDrainState() {
  return {
    draining,
    startedAt,
  };
}

export function assertBuildAdmissionOpen() {
  if (draining) throw new BuildDrainingError();
}
