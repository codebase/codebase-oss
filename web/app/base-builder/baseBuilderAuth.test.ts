import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string) => fs.readFileSync(path.join(__dirname, name), 'utf8');

describe('Base Builder wallet admission', () => {
  it('offers Base Account and browser wallets on Base mainnet', () => {
    const config = fs.readFileSync(path.join(process.cwd(), 'lib/web3/config.ts'), 'utf8');
    const gate = read('BaseBuilderGate.tsx');
    const wallet = read('ConnectWallet.tsx');
    const menu = read('WalletConnectMenu.tsx');

    expect(config).toContain("baseAccount({ appName: 'Codebase' })");
    expect(gate).toContain('<WalletConnectMenu variant="gate" />');
    expect(wallet).toContain('<WalletConnectMenu variant="header" />');
    expect(menu).toContain('connectAsync({ connector, chainId: base.id })');
    expect(menu).toContain('Base Account');
    expect(menu).toContain('Browser wallet');
    expect(menu).toContain('Connect wallet to build');
    expect(menu).toContain('Wallet connection timed out.');
  });

  it('uses direct, ownership-oriented copy in both builder states', () => {
    const gate = read('BaseBuilderGate.tsx');
    const builder = read('page.tsx');

    expect(gate).toContain('Build real apps');
    expect(gate).toContain('on <span className="bbg-accent">Base.</span>');
    expect(gate).toContain('Codebase generates the app');
    expect(gate).toContain('Gas-free sign-in. You own the code.');
    expect(builder).toContain('Build real apps on Base.');
    expect(builder).toContain('Codebase generates the app');
  });

  it('turns invite-only wallet rejection into a recoverable flow', () => {
    const gate = read('BaseBuilderGate.tsx');

    expect(gate).toContain('verifyRes.status === 403');
    expect(gate).toContain('<InviteCodeGate');
    expect(gate).toContain('data-testid="base-builder-invite-gate"');
    expect(gate).toContain('href="/waitlist"');
  });

  it('publishes route-specific Base discovery metadata', () => {
    const layout = read('layout.tsx');

    expect(layout).toContain('buildMetadata({');
    expect(layout).toContain('pathname: "/base-builder"');
    expect(layout).toContain('Build a Base App with AI');
    expect(layout).toContain('published to Base mainnet');
  });
});
