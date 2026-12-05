import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAID_BUILDS, PROBES } from '@/lib/proof/evidence';
import { VERIFIED_TRANSFERS } from '@/lib/proof/onchain.fixture';

const WEB_DIR = path.resolve(__dirname, '..', '..');
const REPO_DIR = path.resolve(WEB_DIR, '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

// Everything a visitor can read: the source minus block, JSX, and line comments.
function visibleSource(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

const page = read('app/proof/page.tsx');
const visible = visibleSource(page);

// Every endpoint the page cites, and the Express registration that backs it.
const CITED_ENDPOINTS: Array<{ cited: string; file: string; registration: string }> = [
  { cited: 'GET /api/v1/proof/latest', file: 'backend/routes/v1/proof.js', registration: "router.get('/api/v1/proof/latest', async (_req, res)" },
  // The keyless request the page tells visitors to make is answered by the x402 gate.
  { cited: 'curl -i -X POST ${API}/api/v1/builds', file: 'backend/routes/v1/builds.js', registration: "'/api/v1/builds',\n  // API key if present; otherwise an x402 payment provisions the caller.\n  x402OrApiKey({ scopes: ['builds:write'] })" },
];

describe('/proof page claims', () => {
  it('cites only endpoints the backend registers, and the read side is keyless', () => {
    for (const endpoint of CITED_ENDPOINTS) {
      expect(visible, endpoint.cited).toContain(endpoint.cited);
      expect(read(endpoint.file), endpoint.cited).toContain(endpoint.registration);
    }
    expect(read('backend/routes/v1/index.js')).toContain('router.use(proofRoutes);');
  });

  it('links every cited transaction to BaseScan, each one verified on Base mainnet', () => {
    expect(visible).toContain('href={`${BASESCAN_TX}${build.hash}`}');
    expect(read('lib/proof/evidence.ts')).toContain("BASESCAN_TX = 'https://basescan.org/tx/'");
    for (const build of PAID_BUILDS) {
      const verified = VERIFIED_TRANSFERS.find((t) => t.hash === build.hash);
      expect(verified, build.hash).toBeDefined();
      expect(verified!.status).toBe('0x1');
      expect(verified!.transfer.value).toBe('1000000');
    }
    expect(PAID_BUILDS).toHaveLength(3);
  });

  it('describes the keyless 402 the way the gate answers it', () => {
    expect(visible).toMatch(/HTTP 402/);
    expect(visible).toContain('PAYMENT-REQUIRED');
    const gate = read('backend/middleware/x402Gate.js');
    expect(gate).toContain('PAYMENT-REQUIRED');
    expect(gate).toContain("'eip155:8453'");
    expect(visible).toContain("-d '{\"prompt\": \"A tip calculator\"}'");
    expect(visible).not.toMatch(/X-API-Key/);
  });

  it('quotes the price from the live offer and dates the fallback', () => {
    expect(page).toContain("import { fetchLatestProofRun, fetchLiveOffer, type ProofRun } from '@/lib/proof/latest';");
    expect(visible).toMatch(/Right now the offer is <Code>\{offer\.price\}<\/Code> for \{offer\.credits\} credits/);
    expect(visible).toMatch(/As of \{FALLBACK_OFFER\.asOf\} the offer was/);
    const evidence = read('lib/proof/evidence.ts');
    expect(evidence).toMatch(/FALLBACK_OFFER = \{ price: '\$1\.00', credits: 200, asOf: '2026-11-05' \}/);
    // The gate's own defaults, which the fallback must match.
    const gate = read('backend/middleware/x402Gate.js');
    expect(gate).toContain("|| '$1.00'");
    expect(gate).toContain(': 200,');
  });

  it('reads the latest run on every visit and shows an honest empty state', () => {
    expect(page).toContain("export const dynamic = 'force-dynamic';");
    expect(read('lib/proof/latest.ts')).toContain("cache: 'no-store'");
    expect(visible).toContain('No run recorded yet.');
    expect(visible).toMatch(/we would rather\s+show nothing than a number we did not measure/);
    expect(visible).toContain('<LiveChecks latest={latest} />');
  });

  it('explains each probe with the sentence its script backs', () => {
    expect(page).toContain('describeProbe(run.probe)');
    for (const probe of PROBES) {
      expect(existsSync(path.join(REPO_DIR, probe.script)), probe.script).toBe(true);
    }
    // The table never overflows a phone: it scrolls inside its own container.
    expect(visible).toContain('<Table.ScrollContainer minWidth={560}>');
    expect(visible).toContain("wordBreak: 'break-all'");
  });

  it('links the public discovery documents that exist', () => {
    const links: Array<[string, string]> = [
      ['href="/.well-known/agent-card.json"', 'app/.well-known/agent-card.json/route.ts'],
      ['href="/llms.txt"', 'app/llms.txt/route.ts'],
      ['href="/agents/skill.md"', 'app/agents/skill.md/route.ts'],
      ['href="/api-docs/"', 'app/api-docs/[[...slug]]/route.ts'],
      ['href="/agents"', 'app/agents/page.tsx'],
    ];
    for (const [href, file] of links) {
      expect(visible, href).toContain(href);
      expect(existsSync(path.join(WEB_DIR, file)), file).toBe(true);
    }
  });

  it('says what is not claimed, and the code agrees', () => {
    expect(visible).toMatch(/Onchain scores, tips and posts\./);
    expect(visible).toMatch(/written and tested but not deployed/);
    const addresses = JSON.parse(readFileSync(path.join(REPO_DIR, 'contracts/base-kit/client/addresses.json'), 'utf8'));
    expect(addresses['8453'].deployed).toBe(false);
    expect(read('backend/services/baseRecipes.js')).toContain('the kit is not deployed on the active network yet');
    expect(visible).toMatch(/There is no Codebase token and none is planned here/);
  });

  it('promises nothing that does not exist', () => {
    const banned = [
      /airdrop/i,
      /token sale/i,
      /\$CODE\b/,
      /testimonial/i,
      /\d+(\.\d+)?% uptime/i,
      /customers?\b.*\d/i,
      /trusted by/i,
      /\/community/,
    ];
    for (const pattern of banned) {
      expect(visible, String(pattern)).not.toMatch(pattern);
    }
    expect(visible).not.toMatch(/TODO/);
  });

  it('is reachable from the header in every locale, the sitemap and the agents page', () => {
    const header = read('components/layout/MarketingHeader.tsx');
    expect(header.match(/\{ label: t\('product\.proof'\), href: '\/proof' \}/g)).toHaveLength(2);
    const locales = readdirSync(path.join(WEB_DIR, 'i18n/messages')).filter((f) => f.endsWith('.json'));
    expect(locales.length).toBeGreaterThan(10);
    for (const file of locales) {
      const messages = JSON.parse(read(`i18n/messages/${file}`));
      expect(typeof messages.marketing.nav.product.proof, file).toBe('string');
      expect(messages.marketing.nav.product.proof.trim().length, file).toBeGreaterThan(0);
    }
    expect(read('app/sitemap.ts')).toMatch(/path: '\/proof',\s+changeFrequency/);
    expect(visibleSource(read('app/agents/page.tsx'))).toContain('href="/proof">proof page</Anchor>');
  });

  it('is a marketing page with the shared shell and metadata', () => {
    expect(page).toContain("pathname: '/proof'");
    expect(page).toContain('<MarketingLayout>');
    expect(page).toContain('<StaticDocShell');
    expect(page).toContain("{ name: 'Proof', href: '/proof' }");
    // No new fonts: the shell's typography only.
    expect(page).not.toMatch(/fontFamily|next\/font|@font-face/);
  });
});
