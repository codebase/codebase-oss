import { describe, it, expect, vi, afterEach } from 'vitest';

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  vi.resetModules();
});

describe('web3 config env resolution', () => {
  it('uses explicit public env values when provided', async () => {
    process.env.NEXT_PUBLIC_BASE_RPC_URL = 'https://example-rpc.invalid';
    process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID = 'custom-project-id';

    const mod = await import('./config');

    expect(mod.baseRpcUrl).toBe('https://example-rpc.invalid');
    expect(mod.walletConnectProjectId).toBe('custom-project-id');
  });

  it('falls back to repository defaults when env is absent', async () => {
    delete process.env.NEXT_PUBLIC_BASE_RPC_URL;
    delete process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

    const mod = await import('./config');

    expect(mod.baseRpcUrl).toBeTruthy();
    expect(mod.walletConnectProjectId).toBeNull();
  });
});
