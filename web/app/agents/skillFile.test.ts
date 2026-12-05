import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GET } from './skill.md/route';
import { SKILL_MD } from './skill.md/skill';

const WEB_DIR = path.resolve(__dirname, '..', '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

/** `{projectId}` and `:id` both become `:param`, so doc and Express paths compare. */
function normalizeRoute(route: string): string {
  return route.replace(/\{[^}]+\}/g, ':param').replace(/:[A-Za-z_]\w*/g, ':param');
}

/** Every `METHOD /api/v1/...` the Express v1 routers register. */
function registeredRoutes(): Set<string> {
  const dir = path.join(WEB_DIR, 'backend/routes/v1');
  const routes = new Set<string>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.js'))) {
    const source = readFileSync(path.join(dir, file), 'utf8');
    for (const match of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'(\/api\/v1\/[^']*)'/g)) {
      routes.add(`${String(match[1]).toUpperCase()} ${normalizeRoute(String(match[2]))}`);
    }
  }
  return routes;
}

function frontMatter(markdown: string): Record<string, string> {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) return {};
  return Object.fromEntries(String(match[1]).split('\n').map((line) => {
    const at = line.indexOf(':');
    return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
  }));
}

describe('/agents/skill.md', () => {
  it('serves the skill file as markdown with a cache header', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(res.headers.get('cache-control')).toMatch(/^public, max-age=\d+/);
    expect(await res.text()).toBe(SKILL_MD);
  });

  it('opens with skill front matter naming codebase and when to use it', () => {
    const meta = frontMatter(SKILL_MD);
    expect(meta.name).toBe('codebase');
    expect(meta.description).toMatch(/web app/);
    expect(meta.description).toMatch(/preview/);
    expect(meta.description).toMatch(/source/);
    expect(Object.keys(meta)).toEqual(['name', 'description']);
  });

  it('stays concise', () => {
    const lines = SKILL_MD.trimEnd().split('\n').length;
    expect(lines).toBeGreaterThanOrEqual(60);
    expect(lines).toBeLessThanOrEqual(130);
  });

  it('cites only endpoints the backend registers', () => {
    const registered = registeredRoutes();
    const cited = [...SKILL_MD.matchAll(/\b(GET|POST|PUT|PATCH|DELETE) (?:https:\/\/codebase\.design)?(\/api\/v1\/[^\s`"'),]*)/g)]
      .map((match) => `${match[1]} ${normalizeRoute(String(match[2]))}`);
    expect(cited.length).toBeGreaterThanOrEqual(8);
    for (const route of cited) {
      expect(registered.has(route), route).toBe(true);
    }
  });

  it('uses the auth header, idempotency and status vocabulary the backend implements', () => {
    expect(SKILL_MD).toContain('X-API-Key: $CODEBASE_API_KEY');
    expect(read('backend/middleware/apiKeyAuth.js')).toContain("req.headers['x-api-key']");

    const idempotency = read('backend/lib/idempotency.js');
    expect(SKILL_MD).toContain('Idempotency-Key');
    expect(SKILL_MD).toMatch(/24 hours/);
    expect(idempotency).toContain('IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60');
    for (const code of ['idempotency_request_in_progress', 'idempotency_key_reused']) {
      expect(SKILL_MD).toContain(code);
      expect(idempotency).toContain(`'${code}'`);
    }

    const builds = read('backend/routes/v1/builds.js');
    expect(builds).toContain('status: { type: string, enum: [building, completed, failed, cancelled, rejected, idle] }');
    for (const status of ['building', 'completed', 'failed', 'cancelled', 'rejected', 'idle']) {
      expect(SKILL_MD).toContain(`\`${status}\``);
    }
    for (const field of ['summary', 'changedFiles', 'queuePosition', 'interrupted']) {
      expect(SKILL_MD).toContain(`\`${field}\``);
      expect(builds).toMatch(new RegExp(`\\b${field}\\b`));
    }
  });

  it('explains failures with codes the backend emits', () => {
    const failure = read('backend/lib/buildFailure.js');
    for (const field of ['code', 'message', 'retryable']) {
      expect(SKILL_MD).toContain(`\`${field}\``);
    }
    expect(SKILL_MD).toContain('key-budget-exhausted');
    expect(failure).toContain("'key-budget-exhausted': {");
    expect(SKILL_MD).toMatch(/402/);
    expect(read('backend/services/creditService.js')).toContain("code: 'insufficient-credits'");
    expect(SKILL_MD).toContain('insufficient-credits');
    expect(SKILL_MD).toContain('https://codebase.design/settings/billing');
    expect(SKILL_MD).toContain('https://codebase.design/settings/api-keys');
  });

  it('describes previewUrl as a browser link with the proven cookie-jar curl', () => {
    expect(SKILL_MD).toMatch(/browser link/);
    expect(SKILL_MD).toMatch(/about 15 minutes/);
    expect(read('backend/lib/previewAccess.js')).toContain('PREVIEW_TOKEN_TTL_MS = 15 * 60 * 1000');
    expect(SKILL_MD).toContain('curl -c jar -b jar -L "$PREVIEW_URL"');
    expect(read('backend/tests/previewHostCurl.test.ts')).toContain("'-c', 'jar', '-b', 'jar', '-L'");
    expect(SKILL_MD).toMatch(/403/);
  });

  it('only publishes with deploys:write when the human asked', () => {
    expect(SKILL_MD).toMatch(/Building never publishes/);
    expect(SKILL_MD).toContain('deploys:write');
    expect(SKILL_MD).toMatch(/human (explicitly )?asked/);
    expect(read('backend/routes/v1/deploys.js')).toContain("router.post('/api/v1/deploys', requireApiKey({ scopes: ['deploys:write'] })");
  });

  it('tells the agent a publish answers 202 and to poll until ready or error', () => {
    expect(SKILL_MD).toMatch(/It answers `202` at once with `\{"deployId", "status": "building", "poll"\}`/);
    expect(SKILL_MD).toMatch(/every few seconds until `status` is `ready`/);
    for (const code of ['BUILD_FAILED', 'LAUNCH_CHECKS_FAILED', 'interrupted']) expect(SKILL_MD).toContain(`\`${code}\``);
    expect(SKILL_MD).not.toMatch(/answers with `deployId` and the public `url`/);
    expect(read('backend/routes/v1/deploys.js')).toContain("pollBase: '/api/v1/deploys/codebase'");
    expect(read('backend/services/codebasePublishJobs.js')).toContain("code: 'BUILD_FAILED'");
    expect(read('mcp-server/src/tools/deploys.js')).toMatch(/call codebase_get_deploy_status until it is ready or error/);
  });

  it('documents the hosted-site lifecycle with routes the backend registers', () => {
    const deploys = read('backend/routes/v1/deploys.js');
    for (const [cited, registration] of [
      ['GET /api/v1/deploys/{provider}/{deployId}', "router.get('/api/v1/deploys/:provider/:deployId', requireApiKey({ scopes: ['deploys:read'] })"],
      ['GET /api/v1/projects/{projectId}/deploys', "router.get('/api/v1/projects/:projectId/deploys', requireApiKey({ scopes: ['deploys:read'] })"],
      ['POST /api/v1/deploys/{deployId}/rollback', "router.post('/api/v1/deploys/:deployId/rollback', requireApiKey({ scopes: ['deploys:write'] })"],
      ['DELETE /api/v1/projects/{projectId}/site', "router.delete('/api/v1/projects/:projectId/site', requireApiKey({ scopes: ['deploys:write'] })"],
    ]) {
      expect(SKILL_MD, cited).toContain(cited);
      expect(deploys, cited).toContain(registration);
    }
    const tools = read('mcp-server/src/tools/deploys.js');
    for (const tool of ['codebase_list_deploys', 'codebase_rollback_deploy', 'codebase_unpublish_site']) {
      expect(SKILL_MD, tool).toContain(tool);
      expect(tools, tool).toContain(tool);
    }
  });

  it('tells a keyless agent it can pay with x402, and makes no onchain-score promise', () => {
    expect(SKILL_MD).toMatch(/No key\? Pay with x402\.\*\*/);
    expect(SKILL_MD).toContain('PAYMENT-REQUIRED');
    expect(SKILL_MD).not.toMatch(/onchain scores/);
  });

  it('names MCP tools the hosted endpoint registers', () => {
    const tools = readdirSync(path.join(WEB_DIR, 'mcp-server/src/tools'))
      .map((name) => readFileSync(path.join(WEB_DIR, 'mcp-server/src/tools', name), 'utf8'))
      .join('\n');
    expect(SKILL_MD).toContain('https://codebase.design/api/mcp');
    expect(SKILL_MD).toContain('Authorization: Bearer');
    const named = [...SKILL_MD.matchAll(/\bcodebase_[a-z_]+/g)].map((match) => match[0]);
    expect(named.length).toBeGreaterThanOrEqual(4);
    for (const tool of named) {
      expect(tools, tool).toContain(`name: "${tool}"`);
    }
    expect(tools).toMatch(/idempotencyKey: z\.string\(\)/);
  });

  it('never tells the agent to reveal the key', () => {
    expect(SKILL_MD).toMatch(/[Nn]ever print/);
    expect(SKILL_MD).not.toMatch(/cb_live_[A-Za-z0-9]/);
  });
});
