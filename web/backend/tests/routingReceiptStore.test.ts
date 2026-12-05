import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import {
  drainPendingRoutingReceipts,
  persistFinalRoutingReceiptFailOpen,
  routingReceiptPayload,
} from '../agent/routingReceiptStore.js';

describe('routingReceiptPayload', () => {
  it('creates a stable compact terminal record without prompt or generated content', () => {
    const session = {
      sessionId: 'session-1',
      projectId: 'project-1',
      buildCount: 1,
      qaUserId: 'private-qa-identity',
      originalPrompt: 'private prompt',
      currentRoutingReceipt: {
        at: 1000,
        buildNumber: 2,
        trafficClass: 'qa',
        phase: 'follow-up',
        reason: 'bounded-react-repair',
        routerMode: 'shadow',
        canaryEnrolled: false,
        routerApplied: false,
        deterministicModel: 'q27fp8',
        recommendedModel: 'd4f',
        selectedModel: 'q27fp8',
        actualModel: 'deepseek-v4-pro',
        semanticRecommendation: {
          status: 'ok',
          latencyMs: 81,
          sourceInputBytes: 1200,
          inputBytes: 800,
          inputTruncated: true,
        },
        queuedAt: 2000,
        executionStartedAt: 2250,
        completedAt: 5000,
        terminalStatus: 'completed',
        qaPassed: true,
        qaResult: 'PASS',
        buildOutcome: 'success',
        providerFallback: { fromModel: 'q27fp8', toModel: 'deepseek-v4-pro' },
      },
    };

    const payload = routingReceiptPayload(session);

    expect(payload).toMatchObject({
      receiptKey: 'session-1:2:1000',
      sessionId: 'session-1',
      projectId: 'project-1',
      trafficClass: 'qa',
      routingReason: 'bounded-react-repair',
      buildNumber: 2,
      recordVersion: 5000,
      recordStage: 3,
      completedAt: 5000,
      queueWaitMs: 250,
      buildExecutionMs: 2750,
      providerFallback: true,
      qaPassed: true,
      sourceInputBytes: 1200,
      inputBytes: 800,
      inputTruncated: true,
    });
    expect(payload).not.toHaveProperty('originalPrompt');
    expect(payload).not.toHaveProperty('messages');
    expect(payload).not.toHaveProperty('qaUserId');
    expect(JSON.stringify(payload)).not.toContain('private prompt');
    expect(JSON.stringify(payload)).not.toContain('private-qa-identity');
  });

  it('uses the immutable build cohort instead of a stale session QA flag', () => {
    const payload = routingReceiptPayload({
      sessionId: 'session-organic',
      userId: 'private-user-id',
      isQaSession: true,
      currentRoutingReceipt: {
        at: 1000,
        buildNumber: 1,
        trafficClass: 'organic',
        routerMode: 'shadow',
        semanticRecommendation: { status: 'ok' },
      },
    });

    expect(payload).toMatchObject({ trafficClass: 'organic' });
    expect(payload).not.toHaveProperty('userId');
    expect(JSON.stringify(payload)).not.toContain('private-user-id');
  });

  it('persists only the deterministic routing reason vocabulary', () => {
    const payload = routingReceiptPayload({
      sessionId: 'session-private-reason',
      currentRoutingReceipt: {
        at: 1000,
        buildNumber: 1,
        reason: 'private prompt text must not become telemetry',
        routerMode: 'shadow',
        semanticRecommendation: { status: 'ok' },
      },
    });

    expect(payload?.routingReason).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('private prompt text');
  });

  it('persists the no-healthy-provider blind default so outages are visible in telemetry (H4)', () => {
    const payload = routingReceiptPayload({
      sessionId: 'session-outage',
      currentRoutingReceipt: {
        at: 1000,
        buildNumber: 1,
        reason: 'no-healthy-provider',
        noHealthyProvider: true,
        routerMode: 'shadow',
      },
    });
    expect(payload?.routingReason).toBe('no-healthy-provider');
  });

  it('uses the lifecycle timestamps as a monotonic stage and version', () => {
    const base = {
      sessionId: 'session-2',
      buildCount: 0,
      currentRoutingReceipt: {
        at: 1000,
        buildNumber: 1,
        routerMode: 'shadow',
        semanticRecommendation: { status: 'error', error: 'semantic-router-timeout' },
      },
    };

    expect(routingReceiptPayload(base)).toMatchObject({ recordStage: 0, recordVersion: 1000 });
    expect(routingReceiptPayload({
      ...base,
      currentRoutingReceipt: { ...base.currentRoutingReceipt, queuedAt: 2000 },
    })).toMatchObject({ recordStage: 1, recordVersion: 2000 });
    expect(routingReceiptPayload({
      ...base,
      currentRoutingReceipt: {
        ...base.currentRoutingReceipt,
        queuedAt: 2000,
        executionStartedAt: 3000,
      },
    })).toMatchObject({ recordStage: 2, recordVersion: 3000 });
  });

  it('keeps failed terminal delivery in a durable outbox and replays it exactly once', async () => {
    const outboxDir = await fs.mkdtemp(path.join(os.tmpdir(), 'routing-receipts-'));
    const session = {
      sessionId: 'session-replay',
      projectId: 'project-replay',
      currentRoutingReceipt: {
        at: 1000,
        buildNumber: 1,
        routerMode: 'shadow',
        canaryEnrolled: false,
        routerApplied: false,
        semanticRecommendation: { status: 'ok', latencyMs: 40 },
        completedAt: 5000,
        terminalStatus: 'completed',
        qaPassed: true,
      },
    };
    const delivered = [];

    try {
      const completion = await persistFinalRoutingReceiptFailOpen(session, {
        outboxDir,
        deliver: async () => { throw new Error('convex unavailable'); },
      });

      expect(completion.persisted).toBe(false);
      expect(session.currentRoutingReceipt).toMatchObject({
        terminalStatus: 'completed',
        qaPassed: true,
      });
      expect((await fs.readdir(outboxDir)).filter((name) => name.endsWith('.json'))).toHaveLength(1);

      const replay = await drainPendingRoutingReceipts({
        outboxDir,
        deliver: async (payload) => {
          delivered.push(payload);
          return { applied: true };
        },
      });
      const secondReplay = await drainPendingRoutingReceipts({
        outboxDir,
        deliver: async (payload) => {
          delivered.push(payload);
          return { applied: false };
        },
      });

      expect(replay).toEqual({ attempted: 1, acknowledged: 1, failed: 0 });
      expect(secondReplay).toEqual({ attempted: 0, acknowledged: 0, failed: 0 });
      expect(delivered).toHaveLength(1);
      expect(delivered[0]).toMatchObject({
        receiptKey: 'session-replay:1:1000',
        terminalStatus: 'completed',
        qaPassed: true,
      });
      expect(await fs.readdir(outboxDir)).toEqual([]);
    } finally {
      await fs.rm(outboxDir, { recursive: true, force: true });
    }
  });
});
