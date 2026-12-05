/**
 * A subagent's provider fallback is the subagent's business: it must not
 * relabel the parent build's routing receipt.
 */
import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const created = vi.hoisted(() => [] as any[]);
vi.mock('../agent/providers.js', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    createProviderClientWithFallback: vi.fn((providerId: string, options: any = {}) => {
      const client = { providerId, options, streamChat: vi.fn() };
      created.push(client);
      return client;
    }),
  };
});

const subagentCalls = vi.hoisted(() => [] as any[]);
vi.mock('../agent/subagent.js', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    createSubagentHandler: vi.fn((opts: any) => {
      subagentCalls.push(opts);
      return vi.fn();
    }),
  };
});

import { createAgentRuntime } from '../agent/nativeStream/modelStreamRunner.js';

describe('createAgentRuntime', () => {
  it('gives subagents a provider that cannot rewrite the build receipt', () => {
    const session: any = {
      sessionId: 'sub-receipt',
      provider: 'deepseek',
      model: 'd4f',
      currentRoutingReceipt: { actualModel: 'd4f' },
    };
    const runtime = createAgentRuntime({
      session,
      projectDir: mkdtempSync(path.join(os.tmpdir(), 'subagent-receipt-')),
      sendAll: vi.fn(),
      abortController: new AbortController(),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    });

    const subagentProvider = subagentCalls.at(-1).provider;
    expect(subagentProvider).not.toBe(runtime.provider);
    expect(subagentProvider.options?.onFallback).toBeUndefined();

    runtime.provider.options.onFallback({ fromModel: 'd4f', toModel: 'deepseek-v4-pro', error: 'down' });
    expect(session.currentRoutingReceipt.actualModel).toBe('deepseek-v4-pro');
  });

  it('arms the soft wrap-up policy on the build governor', () => {
    const runtime = createAgentRuntime({
      session: { sessionId: 'wrap-runtime', provider: 'deepseek', model: 'd4f', scaffoldId: 'scaffold-vanilla', tasks: [] },
      projectDir: mkdtempSync(path.join(os.tmpdir(), 'wrap-runtime-')),
      sendAll: vi.fn(),
      abortController: new AbortController(),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    });
    expect(runtime.governor.summary().wrapUp).toEqual({ trigger: null, nudgedAtMs: null, finished: false });
  });
});
