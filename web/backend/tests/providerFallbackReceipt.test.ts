/**
 * A user who picked a model whose provider is down must be told which model
 * actually built their app, and the receipt billing reads must agree.
 */
import { describe, expect, it, vi } from 'vitest';
import { recordProviderFallback } from '../agent/providerFallbackReceipt.js';

const info = {
  fromModel: 'glm-5.2',
  toModel: 'MiniMax-M2.7-highspeed',
  error: 'provider temporarily unavailable',
  skipped: true,
};

describe('recordProviderFallback', () => {
  it('records the model that actually ran and tells the user once per build', () => {
    const sendAll = vi.fn();
    const session: any = { currentRoutingReceipt: { model: 'glm-5.2', actualModel: 'glm-5.2' } };

    expect(recordProviderFallback(session, info, sendAll)).toBe(true);
    expect(recordProviderFallback(session, info, sendAll)).toBe(false);

    expect(session.currentRoutingReceipt.actualModel).toBe('MiniMax-M2.7-highspeed');
    expect(session.currentRoutingReceipt.providerFallback).toMatchObject({ fromModel: 'glm-5.2', skipped: true });
    expect(sendAll).toHaveBeenCalledTimes(1);
    expect(sendAll).toHaveBeenCalledWith('model-fallback', expect.objectContaining({
      toModel: 'MiniMax-M2.7-highspeed',
      message: 'GLM 5.2 is temporarily unavailable, so MiniMax 2.7 Fast is building this instead.',
    }));
  });

  it('announces again on the next build', () => {
    const sendAll = vi.fn();
    const session: any = { currentRoutingReceipt: { model: 'glm-5.2' } };
    recordProviderFallback(session, info, sendAll);
    session.currentRoutingReceipt = { model: 'glm-5.2' };
    expect(recordProviderFallback(session, info, sendAll)).toBe(true);
    expect(sendAll).toHaveBeenCalledTimes(2);
  });

  it('keeps the repair phase on the receipt', () => {
    const session: any = { currentRoutingReceipt: {} };
    recordProviderFallback(session, { ...info, skipped: false, phase: 'repair' }, vi.fn());
    expect(session.currentRoutingReceipt.providerFallback).toMatchObject({ phase: 'repair' });
    expect(session.currentRoutingReceipt.providerFallback).not.toHaveProperty('skipped');
  });
});
