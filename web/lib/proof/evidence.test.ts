import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BASE_MAINNET,
  PAID_BUILDS,
  PAYER,
  PAY_TO,
  PROBES,
  USDC_ON_BASE,
  USDC_UNITS_PER_DOLLAR,
  describeProbe,
} from './evidence';
import { VERIFIED_TRANSFERS } from './onchain.fixture';

const WEB_DIR = path.resolve(__dirname, '..', '..');
const REPO_DIR = path.resolve(WEB_DIR, '..');
const read = (rel: string) => readFileSync(path.join(rel.startsWith('web/') ? REPO_DIR : WEB_DIR, rel), 'utf8');
const lower = (s: string) => s.toLowerCase();

describe('paid builds the proof page cites', () => {
  it('each hash was verified on Base mainnet as a $1.00 USDC transfer from the payer to the receiver', () => {
    expect(PAID_BUILDS.length).toBeGreaterThan(0);
    for (const build of PAID_BUILDS) {
      const verified = VERIFIED_TRANSFERS.find((t) => t.hash === build.hash);
      expect(verified, build.hash).toBeDefined();
      expect(verified!.status).toBe('0x1');
      expect(verified!.to).toBe(lower(USDC_ON_BASE));
      expect(verified!.transfer.token).toBe(lower(USDC_ON_BASE));
      expect(verified!.transfer.from).toBe(lower(PAYER));
      expect(verified!.transfer.to).toBe(lower(PAY_TO));
      expect(Number(verified!.transfer.value) / USDC_UNITS_PER_DOLLAR).toBe(Number(build.amountUsd));
      expect(build.settledAt).toBe(verified!.blockTime);
    }
  });

  it('cites each transaction once, in settlement order', () => {
    const hashes = PAID_BUILDS.map((b) => b.hash);
    expect(new Set(hashes).size).toBe(hashes.length);
    const times = PAID_BUILDS.map((b) => Date.parse(b.settledAt));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    for (const hash of hashes) expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('names the asset, receiver and network the live x402 gate is configured with', () => {
    // The gate's defaults and the agents page agree on the network; the
    // receiver and asset come from the 402 offer production serves.
    expect(read('backend/middleware/x402Gate.js')).toContain(`'${BASE_MAINNET}'`);
    expect(BASE_MAINNET).toBe('eip155:8453');
    expect(USDC_ON_BASE).toBe('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
    expect(PAY_TO).toBe('0xBFc5dB94E38698119B72335D210217273CB3272A');
  });

  it('states the Orbit Dash builds as the Base recipe the build route accepts', () => {
    const recipes = read('backend/services/baseRecipes.js');
    expect(recipes).toContain("id: 'game'");
    const orbit = PAID_BUILDS.filter((b) => b.built.includes('Orbit Dash'));
    expect(orbit).toHaveLength(2);
    for (const build of orbit) expect(build.built).toContain('scaffold-base, recipe game');
  });
});

describe('probe descriptions', () => {
  it('match the names the release chain records', () => {
    expect(describeProbe('agent-journey-smoke')?.label).toBe('Agent journey');
    expect(describeProbe('publish scaffold-react')?.label).toBe('Publish');
    expect(describeProbe('publish-scaffold-react')?.label).toBe('Publish');
    expect(describeProbe('base-agent-probe')?.label).toBe('Base mini app');
    expect(describeProbe('publisher')).toBeNull();
    expect(describeProbe('something-else')).toBeNull();
  });

  it('describe only steps the probe scripts actually run', () => {
    const steps: Record<string, string[]> = {
      'web/scripts/agent-journey-smoke.mjs': ['creates a limited API key', 'previewUrl', 'follow-up build', 'source export', 'hosted MCP', 'revoke'],
      'web/scripts/publish-probe.mjs': ['publish', 'leak check', 'republish', 'list', 'rollback', 'unpublish'],
      'web/scripts/base-agent-probe.mjs': ['scaffold: scaffold-base, recipe: game', '/game/ route renders the runtime', 'export is a zip'],
    };
    for (const probe of PROBES) {
      const source = read(probe.script);
      for (const step of steps[probe.script]!) expect(source, `${probe.script} ${step}`).toContain(step);
      expect(probe.exercises.endsWith('.')).toBe(true);
      expect(probe.exercises.split('. ').length).toBe(1);
    }
    expect(read('web/scripts/agent-journey-smoke.mjs')).toContain('checks passed');
  });
});
