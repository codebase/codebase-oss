import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { convexMutation } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { resolveGeneratedProjectsDir } from '../lib/projectPaths.js';

const log = createLogger('RoutingReceiptStore');
const DEFAULT_SWEEP_INTERVAL_MS = 5_000;
const DEFAULT_SWEEP_LIMIT = 100;
const ROUTING_REASONS = new Set([
  // A scaffold pinned the tier for this phase in its manifest (`model`).
  'scaffold-first-build',
  'scaffold-repair',
  'scaffold-follow-up',
  // Pre-manifest names of the same three decisions; older receipts carry them.
  'initial-game-build',
  'bounded-react-repair',
  'typed-next-follow-up',
  'initial-complex-build',
  'complex-follow-up',
  'repair-follow-up',
  'visual-follow-up',
  'visual-build',
  'routine-follow-up',
  'focused-initial-build',
  'general-build',
  // Blind default: no provider was healthy at admission (H4). Persisted so an
  // outage is distinguishable from a routing preference in the receipts.
  'no-healthy-provider',
]);

let internalApi = null;
let sweepTimer = null;
let activeSweep = null;

async function getInternalApi() {
  if (!internalApi) {
    internalApi = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal;
  }
  return internalApi;
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function optionalString(value, maxLength = 200) {
  if (value === undefined || value === null || value === '') return undefined;
  return String(value).slice(0, maxLength);
}

function compactRoutingReason(value) {
  const reason = optionalString(value);
  return reason && ROUTING_REASONS.has(reason) ? reason : undefined;
}

export function routingReceiptPayload(session, receipt = session?.currentRoutingReceipt) {
  if (!session?.sessionId || !receipt) return null;
  const at = finite(receipt.at) ?? Date.now();
  const buildNumber = finite(receipt.buildNumber) ?? Math.max(1, Number(session.buildCount) || 1);
  const queuedAt = finite(receipt.queuedAt);
  const executionStartedAt = finite(receipt.executionStartedAt);
  const completedAt = finite(receipt.completedAt);
  const recordStage = completedAt !== undefined
    ? 3
    : executionStartedAt !== undefined
      ? 2
      : queuedAt !== undefined
        ? 1
        : 0;
  const recordVersion = Math.max(
    at,
    queuedAt ?? at,
    executionStartedAt ?? at,
    completedAt ?? at,
  );
  const semantic = receipt.semanticRecommendation ?? {};
  const capacityOverflow = receipt.capacityOverflow?.reason ?? receipt.capacityOverflow;
  const routerMode = optionalString(receipt.routerMode) ?? 'off';
  if (routerMode === 'off') return null;
  const trafficClass = receipt.trafficClass === 'qa' || receipt.trafficClass === 'organic'
    ? receipt.trafficClass
    : undefined;
  const queueWaitMs = finite(receipt.queueWaitMs)
    ?? (queuedAt !== undefined && executionStartedAt !== undefined
      ? Math.max(0, executionStartedAt - queuedAt)
      : undefined);
  const buildExecutionMs = finite(receipt.buildExecutionMs)
    ?? (executionStartedAt !== undefined && completedAt !== undefined
      ? Math.max(0, completedAt - executionStartedAt)
      : undefined);

  return {
    receiptKey: `${session.sessionId}:${buildNumber}:${at}`,
    sessionId: session.sessionId,
    projectId: optionalString(session.projectId),
    trafficClass,
    buildNumber,
    at,
    recordVersion,
    recordStage,
    completedAt,
    phase: optionalString(receipt.phase),
    routingReason: compactRoutingReason(receipt.reason),
    routerMode,
    canaryEnrolled: receipt.canaryEnrolled === true,
    routerApplied: receipt.routerApplied === true,
    deterministicModel: optionalString(receipt.deterministicModel),
    recommendedModel: optionalString(receipt.recommendedModel),
    selectedModel: optionalString(receipt.selectedModel),
    actualModel: optionalString(receipt.actualModel),
    semanticStatus: optionalString(semantic.status) ?? 'unknown',
    semanticError: optionalString(semantic.error),
    semanticLatencyMs: finite(semantic.latencyMs),
    sourceInputBytes: finite(semantic.sourceInputBytes),
    inputBytes: finite(semantic.inputBytes),
    inputTruncated: semantic.inputTruncated === true,
    queueWaitMs,
    buildExecutionMs,
    terminalStatus: optionalString(receipt.terminalStatus),
    qaPassed: typeof receipt.qaPassed === 'boolean' ? receipt.qaPassed : undefined,
    buildOutcome: optionalString(receipt.buildOutcome),
    qaResult: optionalString(receipt.qaResult),
    capacityOverflow: optionalString(capacityOverflow),
    providerFallback: Boolean(receipt.providerFallback),
    policyOverrideReason: optionalString(receipt.policyOverrideReason),
  };
}

export function routingReceiptOutboxDir({
  configured = process.env.ROUTING_RECEIPT_OUTBOX_DIR,
} = {}) {
  const configuredPath = configured?.trim();
  if (configuredPath) {
    return path.isAbsolute(configuredPath)
      ? path.normalize(configuredPath)
      : path.resolve(process.cwd(), configuredPath);
  }
  return path.join(resolveGeneratedProjectsDir(), '.routing-receipt-outbox');
}

function outboxFileName(receiptKey) {
  return `${createHash('sha256').update(receiptKey).digest('hex')}.json`;
}

async function syncDirectory(directory) {
  let handle;
  try {
    handle = await fs.open(directory, 'r');
    await handle.sync();
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EBADF'].includes(error?.code)) throw error;
  } finally {
    await handle?.close();
  }
}

async function writePendingReceipt(payload, outboxDir) {
  await fs.mkdir(outboxDir, { recursive: true, mode: 0o700 });
  await fs.chmod(outboxDir, 0o700);
  const target = path.join(outboxDir, outboxFileName(payload.receiptKey));
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(payload)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(temporary, target);
  await syncDirectory(outboxDir);
  return target;
}

async function acknowledgeReceipt(filePath, outboxDir) {
  await fs.unlink(filePath).catch((error) => {
    if (error?.code !== 'ENOENT') throw error;
  });
  await syncDirectory(outboxDir);
}

async function upsertRoutingReceipt(payload) {
  const api = await getInternalApi();
  const result = await convexMutation(api.routingReceipts.upsert, payload);
  if (!result || typeof result.applied !== 'boolean') {
    throw new Error('Routing receipt persistence did not return an acknowledgement');
  }
  return result;
}

export async function persistFinalRoutingReceipt(session, {
  outboxDir = routingReceiptOutboxDir(),
  deliver = upsertRoutingReceipt,
} = {}) {
  const payload = routingReceiptPayload(session);
  if (!payload) return null;
  const pendingPath = await writePendingReceipt(payload, outboxDir);
  const result = await deliver(payload);
  if (!result || typeof result.applied !== 'boolean') throw new Error('Routing receipt delivery was not acknowledged');
  await acknowledgeReceipt(pendingPath, outboxDir);
  return result;
}

export async function persistFinalRoutingReceiptFailOpen(session, options = {}) {
  try {
    const result = await persistFinalRoutingReceipt(session, options);
    return { persisted: true, skipped: result === null, result };
  } catch (error) {
    log.warn('Final routing receipt queued for replay', {
      sessionId: session?.sessionId,
      error: error?.message,
    });
    return { persisted: false, skipped: false, error };
  }
}

async function drainPendingRoutingReceiptsInner({
  outboxDir,
  deliver,
  limit,
}) {
  let entries;
  try {
    entries = await fs.readdir(outboxDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return { attempted: 0, acknowledged: 0, failed: 0 };
    throw error;
  }

  const pending = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort()
    .slice(0, limit);
  let acknowledged = 0;
  let failed = 0;
  for (const name of pending) {
    const filePath = path.join(outboxDir, name);
    try {
      const payload = JSON.parse(await fs.readFile(filePath, 'utf8'));
      const result = await deliver(payload);
      if (!result || typeof result.applied !== 'boolean') throw new Error('Routing receipt replay was not acknowledged');
      await acknowledgeReceipt(filePath, outboxDir);
      acknowledged += 1;
    } catch (error) {
      failed += 1;
      log.warn('Routing receipt replay failed', { file: name, error: error?.message });
    }
  }
  return { attempted: pending.length, acknowledged, failed };
}

export async function drainPendingRoutingReceipts({
  outboxDir = routingReceiptOutboxDir(),
  deliver = upsertRoutingReceipt,
  limit = DEFAULT_SWEEP_LIMIT,
} = {}) {
  if (activeSweep) return activeSweep;
  activeSweep = drainPendingRoutingReceiptsInner({
    outboxDir,
    deliver,
    limit: Math.max(1, Number(limit) || DEFAULT_SWEEP_LIMIT),
  }).finally(() => {
    activeSweep = null;
  });
  return activeSweep;
}

export function startRoutingReceiptOutboxSweeper({
  intervalMs = DEFAULT_SWEEP_INTERVAL_MS,
} = {}) {
  if (sweepTimer) return;
  void drainPendingRoutingReceipts().catch((error) => {
    log.warn('Initial routing receipt replay failed', { error: error?.message });
  });
  sweepTimer = setInterval(() => {
    void drainPendingRoutingReceipts().catch((error) => {
      log.warn('Routing receipt sweep failed', { error: error?.message });
    });
  }, Math.max(1_000, Number(intervalMs) || DEFAULT_SWEEP_INTERVAL_MS));
  sweepTimer.unref?.();
}

export function stopRoutingReceiptOutboxSweeper() {
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
}
