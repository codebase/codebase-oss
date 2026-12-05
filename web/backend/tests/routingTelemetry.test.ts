import { describe, expect, it } from 'vitest';

import {
  finalizeRoutingTelemetry,
  markRoutingExecutionStarted,
  markRoutingQueued,
} from '../agent/routingTelemetry.js';

describe('routing telemetry', () => {
  it('records queue depth, queue wait, execution time, and terminal state', () => {
    const receipt: any = { routerMode: 'shadow', deterministicModel: 'd4f' };
    markRoutingQueued(receipt, {
      at: 1_000,
      globalQueue: { active: 2, pending: 3 },
      providerQueue: { active: 1, pending: 2, limit: 4 },
    });
    markRoutingExecutionStarted(receipt, { at: 61_000 });
    finalizeRoutingTelemetry(receipt, {
      at: 661_000,
      terminalStatus: 'completed',
      qaPassed: true,
      repairAttempts: 1,
      fileCount: 9,
    });

    expect(receipt).toMatchObject({
      queuedAt: 1_000,
      executionStartedAt: 61_000,
      completedAt: 661_000,
      queueWaitMs: 60_000,
      buildExecutionMs: 600_000,
      totalElapsedMs: 660_000,
      terminalStatus: 'completed',
      qaPassed: true,
      repairAttempts: 1,
      fileCount: 9,
      queueSnapshot: {
        globalActive: 2,
        globalPending: 3,
        providerActive: 1,
        providerPending: 2,
        providerLimit: 4,
      },
    });
  });

  it('fails closed to non-negative finite values and is a no-op without a receipt', () => {
    expect(markRoutingQueued(null)).toBeNull();
    expect(markRoutingExecutionStarted(null)).toBeNull();
    expect(finalizeRoutingTelemetry(null)).toBeNull();

    const receipt: any = {};
    markRoutingQueued(receipt, {
      at: 100,
      globalQueue: { active: -1, pending: Number.NaN },
      providerQueue: { limit: -3 },
    });
    markRoutingExecutionStarted(receipt, { at: 50 });
    finalizeRoutingTelemetry(receipt, {
      at: 25,
      repairAttempts: -2,
      fileCount: Number.NaN,
    });
    expect(receipt.queueWaitMs).toBe(0);
    expect(receipt.buildExecutionMs).toBe(0);
    expect(receipt.totalElapsedMs).toBe(0);
    expect(receipt.repairAttempts).toBe(0);
    expect(receipt.fileCount).toBe(0);
    expect(receipt.queueSnapshot).toEqual({
      globalActive: 0,
      globalPending: 0,
      providerActive: 0,
      providerPending: 0,
      providerLimit: 0,
    });
    expect(receipt).not.toHaveProperty('qaPassed');
  });
});
