import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runChecklist } from '../services/publishChecklist.js';

const roots: string[] = [];

async function makeBaseProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'base-publish-check-'));
  roots.push(root);
  await mkdir(path.join(root, '.codebase'), { recursive: true });
  await mkdir(path.join(root, 'lib', 'web3'), { recursive: true });
  await mkdir(path.join(root, 'app'), { recursive: true });
  await mkdir(path.join(root, 'out'), { recursive: true });
  await writeFile(path.join(root, '.codebase', 'scaffold-manifest.json'), JSON.stringify({ scaffoldId: 'scaffold-base' }));
  await writeFile(path.join(root, 'lib', 'web3', 'config.ts'), `
    import { baseAccount } from "wagmi/connectors";
    import { baseSepolia } from "wagmi/chains";
    import { Attribution } from "ox/erc8021";
    export const activeChain = baseSepolia;
    baseAccount({ appName: "Test" });
    const builderCodes = [
      process.env.NEXT_PUBLIC_CODEBASE_BUILDER_CODE,
      process.env.NEXT_PUBLIC_BUILDER_CODE,
    ];
    const dataSuffix = Attribution.toDataSuffix({ codes: builderCodes });
  `);
  await writeFile(path.join(root, 'app', 'ConnectWallet.tsx'), 'connect({ connector, chainId: activeChain.id });');
  await writeFile(path.join(root, 'app', 'page.tsx'), 'useWaitForTransactionReceipt({ hash });');
  await writeFile(path.join(root, 'next.config.ts'), 'export default { output: "export" };');
  await writeFile(path.join(root, '.env.production'), 'NEXT_PUBLIC_TIP_RECIPIENT=0x1111111111111111111111111111111111111111\n');
  await writeFile(path.join(root, 'out', 'index.html'), '<html lang="en"><head><title>App</title><meta name="description" content="x"></head><body><h1>App</h1></body></html>');
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('Base publish checklist', () => {
  it('accepts a built app with official wallet and explicit chain wiring', async () => {
    const result = await runChecklist(await makeBaseProject());
    expect(result.canPublish).toBe(true);
    expect(result.checks.filter((check) => check.status === 'fail')).toEqual([]);
    expect(result.checks.find((check) => check.name === 'Builder Code ready')?.status).toBe('pass');
  });

  it('requires the exact mainnet build setting for production publish', async () => {
    const root = await makeBaseProject();
    const sepolia = await runChecklist(root, {
      requiredBaseNetwork: 'mainnet',
      productionBuildEnv: { NEXT_PUBLIC_BASE_NETWORK: 'sepolia' },
    });
    expect(sepolia.canPublish).toBe(false);
    expect(sepolia.checks.find((check) => check.name === 'Production network')?.status).toBe('fail');

    const mainnet = await runChecklist(root, {
      requiredBaseNetwork: 'mainnet',
      productionBuildEnv: { NEXT_PUBLIC_BASE_NETWORK: 'mainnet' },
    });
    expect(mainnet.checks.find((check) => check.name === 'Production network')?.status).toBe('pass');
  });

  it('blocks a Payments recipe app without a real production payment recipient', async () => {
    const root = await makeBaseProject();
    await rm(path.join(root, '.env.production'));

    const result = await runChecklist(root, { recipe: 'payments' });

    expect(result.canPublish).toBe(false);
    expect(result.checks.find((check) => check.name === 'Payment recipient')?.status).toBe('fail');
  });

  it('reads the recipe the session persisted with the project', async () => {
    const root = await makeBaseProject();
    await rm(path.join(root, '.env.production'));
    await writeFile(path.join(root, '.codebase-metadata.json'), JSON.stringify({ scaffoldId: 'scaffold-base', recipe: 'payments' }));

    const result = await runChecklist(root);
    expect(result.checks.find((check) => check.name === 'Payment recipient')?.status).toBe('fail');
  });

  it('holds any recipe that reads the payment recipient to the same bar, and no other', async () => {
    const root = await makeBaseProject();
    await rm(path.join(root, '.env.production'));

    const social = await runChecklist(root, { recipe: 'social' });
    expect(social.checks.find((check) => check.name === 'Payment recipient')).toBeUndefined();
    expect(social.canPublish).toBe(true);

    await writeFile(path.join(root, 'app', 'page.tsx'), 'const to = process.env.NEXT_PUBLIC_TIP_RECIPIENT; useWaitForTransactionReceipt({ hash });');
    const grownPayments = await runChecklist(root, { recipe: 'social' });
    expect(grownPayments.checks.find((check) => check.name === 'Payment recipient')?.status).toBe('fail');
  });

  it('reports quality problems without blocking an otherwise valid publish', async () => {
    const root = await makeBaseProject();
    await writeFile(path.join(root, 'out', 'large.js'), 'x'.repeat(1_600 * 1024));
    await writeFile(
      path.join(root, 'out', 'index.html'),
      '<html lang="en"><head><title>App</title><meta name="description" content="x"></head><body><h1>App</h1><img src="hero.png"></body></html>',
    );

    const result = await runChecklist(root);

    expect(result.canPublish).toBe(true);
    expect(result.checks.find((check) => check.name === 'JS bundle size')?.status).toBe('warn');
    expect(result.checks.find((check) => check.name === 'Image alt text')?.status).toBe('warn');
  });

  it('blocks chain drift and missing static output; zero addresses are advisory', async () => {
    const root = await makeBaseProject();
    await writeFile(path.join(root, 'app', 'ConnectWallet.tsx'), 'connect({ connector }); const target = "0x0000000000000000000000000000000000000000";');
    await rm(path.join(root, 'out'), { recursive: true, force: true });

    const result = await runChecklist(root);
    expect(result.canPublish).toBe(false);
    expect(result.checks.filter((check) => check.status === 'fail').map((check) => check.name)).toEqual(expect.arrayContaining([
      'Wallet chain matches app',
      'Static production build',
    ]));
    // The regex cannot tell a transaction target from an address(0) guard,
    // so a zero address warns instead of blocking the publish.
    expect(result.checks.find((check) => check.name === 'No zero-address transactions')?.status).toBe('warn');
  });
});
