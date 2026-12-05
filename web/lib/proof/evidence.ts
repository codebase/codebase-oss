/**
 * What the /proof page states, as data, so a test can hold every line to
 * the chain (lib/proof/onchain.fixture.ts) and to the probe scripts.
 */

export const BASE_MAINNET = 'eip155:8453';
export const BASE_CHAIN_NAME = 'Base';
export const USDC_ON_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const PAY_TO = '0xBFc5dB94E38698119B72335D210217273CB3272A';
export const PAYER = '0xfC14C71745859356D23989282Fbd24d9Fc61C34B';
export const BASESCAN_TX = 'https://basescan.org/tx/';
export const BASESCAN_ADDRESS = 'https://basescan.org/address/';
/** USDC has six decimals: 1_000_000 units is $1.00. */
export const USDC_UNITS_PER_DOLLAR = 1_000_000;

export interface PaidBuild {
  hash: string;
  /** Block time of the settlement, UTC. */
  settledAt: string;
  amountUsd: string;
  title: string;
  built: string;
  /** Measured from the backend's request log for that payment. */
  facts: string[];
}

export const PAID_BUILDS: PaidBuild[] = [
  {
    hash: '0x8703401e56a0e10181e0032e634a7086296e7226b1ef48414739ef94ff52ef89',
    settledAt: '2026-10-05T21:09:19Z',
    amountUsd: '1.00',
    title: 'The first live payment',
    built: 'A tip calculator',
    facts: [
      'The payment settled in about 5 seconds.',
      'The response carried a new API key with the credits the dollar bought.',
      'The build completed on that key.',
    ],
  },
  {
    hash: '0xa4bebed635114d9984cf6030dbe59b1bc1d835def019c7841f9373e7ac74be20',
    settledAt: '2026-10-05T23:46:29Z',
    amountUsd: '1.00',
    title: 'A stranger agent, from the public docs alone',
    built: 'Orbit Dash, a Base mini game (scaffold-base, recipe game)',
    facts: [
      'The agent had only the public docs and a wallet: no account, no key.',
      '2.1 seconds from its first request to a working key.',
      'That build exposed a bug we fixed the same day.',
    ],
  },
  {
    hash: '0xfa7a401ca380865136cb886ad4ff9268ef90e30bb61f7dfe65e6fb02063540f2',
    settledAt: '2026-10-06T00:11:57Z',
    amountUsd: '1.00',
    title: 'The same agent, after the fix',
    built: 'Orbit Dash, a Base mini game (scaffold-base, recipe game)',
    facts: [
      'Built in 431 seconds.',
      'The preview served and /game/ rendered the canvas runtime.',
      'The source exported as a 342 KB zip.',
    ],
  },
];

export interface ProbeDescription {
  /** Matches the start of the probe name the release chain records. */
  prefix: string;
  label: string;
  /** One plain sentence: what the probe exercises, in order. */
  exercises: string;
  script: string;
}

export const PROBES: ProbeDescription[] = [
  {
    prefix: 'agent-journey-smoke',
    label: 'Agent journey',
    exercises: 'Creates a limited key, builds, opens the preview, requests a change, exports the source, lists the hosted MCP tools, then revokes the key.',
    script: 'web/scripts/agent-journey-smoke.mjs',
  },
  {
    prefix: 'publish',
    label: 'Publish',
    exercises: 'Publishes a site, checks nothing private leaked, republishes a change, reads the history, rolls back, then unpublishes.',
    script: 'web/scripts/publish-probe.mjs',
  },
  {
    prefix: 'base-agent-probe',
    label: 'Base mini app',
    exercises: 'Builds a Base mini game through the game recipe, confirms /game/ renders the runtime, then exports the source.',
    script: 'web/scripts/base-agent-probe.mjs',
  },
];

export function describeProbe(probe: string): ProbeDescription | null {
  const name = probe.trim().toLowerCase();
  return PROBES.find((p) => name === p.prefix || name.startsWith(`${p.prefix} `) || name.startsWith(`${p.prefix}-`)) ?? null;
}

/** The price the page falls back to when the live 402 offer is unreachable. */
export const FALLBACK_OFFER = { price: '$1.00', credits: 200, asOf: '2026-11-05' };
