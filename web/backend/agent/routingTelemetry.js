function safeTimestamp(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function markRoutingQueued(receipt, {
  at = Date.now(),
  globalQueue = {},
  providerQueue = {},
} = {}) {
  if (!receipt) return null;
  const queuedAt = safeTimestamp(at, Date.now());
  Object.assign(receipt, {
    queuedAt,
    queueSnapshot: {
      globalActive: Math.max(0, Number(globalQueue.active) || 0),
      globalPending: Math.max(0, Number(globalQueue.pending) || 0),
      providerActive: Math.max(0, Number(providerQueue.active) || 0),
      providerPending: Math.max(0, Number(providerQueue.pending) || 0),
      providerLimit: Math.max(0, Number(providerQueue.limit) || 0),
    },
  });
  return receipt;
}

export function markRoutingExecutionStarted(receipt, { at = Date.now() } = {}) {
  if (!receipt) return null;
  const executionStartedAt = safeTimestamp(at, Date.now());
  receipt.executionStartedAt = executionStartedAt;
  receipt.queueWaitMs = Math.max(
    0,
    executionStartedAt - safeTimestamp(receipt.queuedAt, executionStartedAt),
  );
  return receipt;
}

export function finalizeRoutingTelemetry(receipt, {
  at = Date.now(),
  terminalStatus,
  qaPassed,
  repairAttempts = 0,
  fileCount = 0,
} = {}) {
  if (!receipt) return null;
  const completedAt = safeTimestamp(at, Date.now());
  const executionStartedAt = safeTimestamp(receipt.executionStartedAt, completedAt);
  const queuedAt = safeTimestamp(receipt.queuedAt, executionStartedAt);
  const terminal = {
    completedAt,
    queueWaitMs: Math.max(0, executionStartedAt - queuedAt),
    buildExecutionMs: Math.max(0, completedAt - executionStartedAt),
    totalElapsedMs: Math.max(0, completedAt - queuedAt),
    terminalStatus: terminalStatus || 'unknown',
    repairAttempts: Math.max(0, Number(repairAttempts) || 0),
    fileCount: Math.max(0, Number(fileCount) || 0),
  };
  if (typeof qaPassed === 'boolean') terminal.qaPassed = qaPassed;
  Object.assign(receipt, terminal);
  return receipt;
}
