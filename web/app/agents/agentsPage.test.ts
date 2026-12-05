import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(__dirname, '..', '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

// Everything a visitor can read: the source minus block, JSX, and line comments.
// The TODO block for unshipped work lives in comments on purpose.
function visibleSource(source: string): string {
  return source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

const page = read('app/agents/page.tsx');
const visible = visibleSource(page);

// Every endpoint the page cites, and the Express registration that backs it.
const CITED_ENDPOINTS: Array<{ cited: string; file: string; registration: string }> = [
  // Build creation takes an API key or, without one, a settled x402 payment.
  { cited: 'POST /api/v1/builds', file: 'backend/routes/v1/builds.js', registration: "'/api/v1/builds',\n  // API key if present; otherwise an x402 payment provisions the caller.\n  x402OrApiKey({ scopes: ['builds:write'] })" },
  { cited: 'GET /api/v1/builds/{sessionId}/status', file: 'backend/routes/v1/builds.js', registration: "router.get('/api/v1/builds/:sessionId/status', requireApiKey({ scopes: ['builds:read'] })" },
  { cited: 'GET /api/v1/builds/{sessionId}/events', file: 'backend/routes/v1/builds.js', registration: "router.get('/api/v1/builds/:sessionId/events', requireApiKey({ scopes: ['builds:read'] })" },
  { cited: 'POST /api/v1/builds/{sessionId}/preview', file: 'backend/routes/v1/builds.js', registration: "router.post('/api/v1/builds/:sessionId/preview', requireApiKey({ scopes: ['builds:read'] })" },
  { cited: 'POST /api/v1/builds/{sessionId}/cancel', file: 'backend/routes/v1/builds.js', registration: "router.post('/api/v1/builds/:sessionId/cancel', requireApiKey({ scopes: ['builds:write'] })" },
  { cited: 'GET /api/v1/projects/{projectId}/export', file: 'backend/routes/v1/projects.js', registration: "router.get('/api/v1/projects/:id/export', requireApiKey({ scopes: ['projects:read'] })" },
  { cited: 'GET /api/v1/whoami', file: 'backend/routes/v1/whoami.js', registration: "router.get('/api/v1/whoami', requireApiKey()" },
  { cited: 'POST /api/v1/deploys', file: 'backend/routes/v1/deploys.js', registration: "router.post('/api/v1/deploys', requireApiKey({ scopes: ['deploys:write'] })" },
  { cited: 'GET /api/v1/deploys/{provider}/{deployId}', file: 'backend/routes/v1/deploys.js', registration: "router.get('/api/v1/deploys/:provider/:deployId', requireApiKey({ scopes: ['deploys:read'] })" },
  { cited: 'GET /api/v1/projects/{projectId}/deploys', file: 'backend/routes/v1/deploys.js', registration: "router.get('/api/v1/projects/:projectId/deploys', requireApiKey({ scopes: ['deploys:read'] })" },
  { cited: 'POST /api/v1/deploys/{deployId}/rollback', file: 'backend/routes/v1/deploys.js', registration: "router.post('/api/v1/deploys/:deployId/rollback', requireApiKey({ scopes: ['deploys:write'] })" },
  { cited: 'DELETE /api/v1/projects/{projectId}/site', file: 'backend/routes/v1/deploys.js', registration: "router.delete('/api/v1/projects/:projectId/site', requireApiKey({ scopes: ['deploys:write'] })" },
];

describe('/agents page claims', () => {
  it('cites only endpoints the backend registers, with the scope the page names', () => {
    for (const endpoint of CITED_ENDPOINTS) {
      expect(visible, endpoint.cited).toContain(endpoint.cited);
      expect(read(endpoint.file), endpoint.cited).toContain(endpoint.registration);
    }
  });

  it('names exactly the scopes a limited agent key needs, all self-grantable', () => {
    const panel = read('app/(app)/(shell)/settings/components/ApiKeysPanel.tsx');
    for (const scope of ['builds:write', 'builds:read', 'projects:read']) {
      expect(visible).toContain(scope);
      expect(panel).toContain(`value: '${scope}'`);
    }
    // Privileged scopes are refused for session users; never suggest them.
    expect(visible).not.toContain('admin:*');
    expect(visible).not.toContain('chat:admin');
  });

  it('sends key creation to the real settings tab, open to any account', () => {
    expect(visible).toContain('href="/settings/api-keys"');
    expect(read('app/(app)/(shell)/settings/[tab]/page.tsx')).toMatch(/BASE_TABS = new Set\(\[[^\]]*'api-keys'/);
    // Settings shows the key panel without a plan gate, so neither may the page.
    expect(read('app/(app)/(shell)/settings/components/SettingsPageClient.tsx')).not.toMatch(/API access requires/);
    expect(visible).not.toMatch(/paid plan|plan required/i);
    expect(visible).toContain('Add credits.');
  });

  it('describes Idempotency-Key the way the build routes implement it', () => {
    const builds = read('backend/routes/v1/builds.js');
    const idempotency = read('backend/lib/idempotency.js');
    expect(visible).toContain('-H "Idempotency-Key: ');
    expect(builds).toMatch(/'\/api\/v1\/builds',[\s\S]{0,200}buildIdempotency/);
    expect(visible).toMatch(/Idempotency-Key<\/Code> within 24 hours returns the original build/);
    expect(idempotency).toContain('IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60');
    expect(visible).toMatch(/different request returns 409/);
  });

  it('names the handoff fields the status and preview responses return', () => {
    const handoff = read('backend/lib/agentHandoff.js');
    for (const field of ['previewUrl', 'previewExpiresAt', 'workspaceUrl', 'sourceUrl', 'failure']) {
      expect(visible, field).toContain(field);
      expect(handoff, field).toMatch(new RegExp(`\\b${field}\\b`));
    }
    // The link works outside a browser session because it carries a
    // short-lived token; the page has to say it expires, and when.
    expect(visible).toMatch(/without signing\s+in/);
    expect(visible).toMatch(/short-lived token and expires/);
    expect(visible).toMatch(/about 15\s+minutes/);
    expect(read('backend/lib/previewAccess.js')).toContain('PREVIEW_TOKEN_TTL_MS = 15 * 60 * 1000');
    // The old signed-in-only path is gone from the guidance.
    expect(visible).not.toMatch(/previewPath/);
  });

  it('points per-key spending limits at Settings and names the 402 code', () => {
    expect(visible).toMatch(/set a spending limit in credits/);
    expect(read('app/(app)/(shell)/settings/components/ApiKeysPanel.tsx')).toContain('Spending limit (credits)');
    expect(visible).toContain('key-budget-exhausted');
    expect(read('backend/lib/apiKeyBudget.js')).toContain("code: 'key-budget-exhausted'");
  });

  it('says publishing needs deploys:write, which a new key does not get by default', () => {
    const panel = read('app/(app)/(shell)/settings/components/ApiKeysPanel.tsx');
    expect(visible).toMatch(/Building never publishes/);
    expect(visible).toMatch(/deploys:write, which is not selected by default/);
    expect(panel).toMatch(/useState<string\[\]>\(\['projects:read'\]\)/);
    expect(visible).toMatch(/make a project public or unlisted/);
    expect(read('backend/routes/v1/projects.js')).toContain("required: ['deploys:write']");
  });

  it('says a Codebase publish answers 202 and is polled to its result', () => {
    expect(visible).toMatch(/Answers 202 right away with status building, a deploy id and the poll path/);
    expect(visible).toMatch(/poll that path until it reads ready \(with the public URL\) or error \(with a code and message\)/);
    expect(visible).toMatch(/Poll every few seconds until it is ready or error/);
    expect(visible).not.toMatch(/returns a deploy id and the public URL/);
    const route = read('backend/routes/v1/deploys.js');
    expect(route).toContain("pollBase: '/api/v1/deploys/codebase'");
    expect(read('backend/services/codebasePublishJobs.js')).toContain("status: 202,");
    expect(read('backend/services/codebaseDeployStatus.js')).toContain("code: 'interrupted'");
  });

  it('uses the API key header the backend reads', () => {
    expect(visible).toContain('X-API-Key: $CODEBASE_API_KEY');
    expect(read('backend/middleware/apiKeyAuth.js')).toContain("req.headers['x-api-key']");
  });

  it('promises nothing that does not exist', () => {
    const banned = [
      /\bAP2\b/,
      /agent[- ]plans?/i,
      /agent[- ]native/i,
      /first-class customers/i,
      /registers you/i,
      /\/community/,
      /testimonial/i,
      // Gallery publishing takes an OAuth token; an API key cannot reach it.
      /gallery:write/i,
    ];
    for (const pattern of banned) {
      expect(visible, String(pattern)).not.toMatch(pattern);
    }
  });

  it('connects MCP clients to the hosted endpoint with the same API key', () => {
    expect(visible).toContain('https://codebase.design/api/mcp');
    expect(visible).toMatch(/claude mcp add --transport http codebase/);
    expect(visible).toMatch(/Authorization: Bearer/);
    // The package is not on npm; only the hosted endpoint is offered.
    expect(visible).not.toMatch(/npx @codebase\/mcp-server/);
    // claude.ai and ChatGPT connectors sign in with OAuth: paste the URL, no key.
    expect(visible).toMatch(/In claude\.ai or ChatGPT, add a custom connector with the URL/);
    expect(visible).toMatch(/choose its credit limit/);
    expect(visible).not.toMatch(/can.t use the endpoint yet/);
  });

  it('calls previewUrl a browser link and gives scripts the cookie-jar curl', () => {
    expect(visible).toMatch(/previewUrl<\/Code> is a browser link/);
    expect(visible).toContain('curl -c jar -b jar -L &quot;$PREVIEW_URL&quot;');
    expect(visible).toMatch(/403/);
    // The documented command is proven against the preview host in the backend suite.
    expect(read('backend/tests/previewHostCurl.test.ts')).toContain("'-c', 'jar', '-b', 'jar', '-L'");
  });

  it('shows the completion summary a finished build returns', () => {
    expect(visible).toMatch(/"summary": "/);
    expect(read('backend/routes/v1/builds.js')).toMatch(/summary: \{ type: string, maxLength: 600/);
  });

  it('offers the skill file next to the connect step', () => {
    expect(visible).toContain('curl -O https://codebase.design/agents/skill.md');
    expect(visible).toContain('.claude/skills/codebase/SKILL.md');
    expect(visible).toMatch(/Give your agent the skill file/);
    const connect = visible.indexOf('Connect your agent.');
    expect(connect).toBeGreaterThan(-1);
    expect(visible.indexOf('Give your agent the skill file')).toBeGreaterThan(connect);
    expect(read('app/agents/skill.md/route.ts')).toContain("'Content-Type': 'text/markdown; charset=utf-8'");
  });

  it('offers the Base starter with the recipes the build route accepts', () => {
    const recipes = read('backend/services/baseRecipes.js');
    for (const id of ['game', 'payments', 'social', 'mint']) {
      expect(visible, id).toContain(`<Code>${id}</Code>`);
      expect(recipes, id).toContain(`id: '${id}'`);
    }
    expect(visible).toContain('"scaffold": "scaffold-base", "recipe": "game"');
    expect(read('backend/routes/v1/builds.js')).toMatch(/recipe requires scaffold/);
  });

  it('describes keyless x402 payment the way the gate implements it', () => {
    expect(visible).toMatch(/answers <Code>402<\/Code> with an x402 payment offer in USDC on Base/);
    const gate = read('backend/middleware/x402Gate.js');
    expect(gate).toContain("'eip155:8453'");
    expect(read('backend/routes/v1/builds.js')).toContain('x402OrApiKey');
  });

  it('has no leftover agents-page TODO', () => {
    expect(page).not.toMatch(/TODO\(agents-page\)/);
    expect(visible).not.toMatch(/TODO/);
  });
});
