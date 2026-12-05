import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { TEMPLATES } from './(app)/(shell)/templates/templateData';
import { GET as getLlms } from './llms.txt/route';
import { GET as getLlmsFull } from './llms-full.txt/route';

describe('LLM index routes', () => {
  const originalEnv = process.env.NEXT_PUBLIC_BASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = originalEnv;
  });

  it('lists featured template detail links in llms.txt', async () => {
    const body = await (await getLlms()).text();
    const featured = TEMPLATES.filter((template) => template.featured).slice(0, 6);

    for (const template of featured) {
      expect(body).toContain(`https://codebase.design/templates/${template.slug}`);
    }
  });

  it('lists every static template detail link in llms-full.txt', async () => {
    const body = await (await getLlmsFull()).text();

    for (const template of TEMPLATES) {
      expect(body).toContain(`https://codebase.design/templates/${template.slug}`);
    }
  });

  it('lists stable public route links in both LLM indexes', async () => {
    const shortBody = await (await getLlms()).text();
    const fullBody = await (await getLlmsFull()).text();
    const routes = [
      '/ai-website-builder',
      '/ai-app-builder',
      '/changelog',
      '/downloads',
      '/frameworks',
      '/security',
      '/skills',
      '/terms',
      '/privacy',
      '/dpa',
    ];

    for (const route of routes) {
      expect(shortBody).toContain(`https://codebase.design${route}`);
      expect(fullBody).toContain(`https://codebase.design${route}`);
    }
  });

  it('points agents at the working API path with the real auth header', async () => {
    const body = await (await getLlms()).text();
    const section = body.slice(body.indexOf('## For AI agents'), body.indexOf('## Core docs'));

    expect(section).toContain('https://codebase.design/agents');
    expect(section).toContain('[Agent skill file](https://codebase.design/agents/skill.md)');
    expect(section).toContain('https://codebase.design/docs/api');
    expect(section).toContain('https://codebase.design/api-docs');
    expect(section).toContain('https://codebase.design/settings/api-keys');
    expect(section).toContain('`X-API-Key: <key>`');
    for (const path of [
      'POST https://codebase.design/api/v1/builds',
      'GET https://codebase.design/api/v1/builds/{sessionId}/status',
      'POST https://codebase.design/api/v1/builds/{sessionId}/preview',
      'POST https://codebase.design/api/v1/builds/{sessionId}/cancel',
      'GET https://codebase.design/api/v1/projects/{projectId}/export',
    ]) {
      expect(section).toContain(path);
    }
    // Any signed-in account can create keys; no plan gate.
    expect(section).not.toMatch(/paid plan|plan required/i);
    expect(section).toContain('https://codebase.design/settings/billing');
    expect(section).toMatch(/Any signed-in account can create keys/);
    // Shipped agent features, each backed by the build routes.
    expect(section).toContain('`Idempotency-Key`');
    for (const field of ['previewUrl', 'previewExpiresAt', 'workspaceUrl', 'sourceUrl', 'failure']) {
      expect(section).toContain(`\`${field}\``);
    }
    expect(section).toMatch(/without signing in; its short-lived token expires/);
    expect(section).toMatch(/browser link/);
    expect(section).toContain('`curl -c jar -b jar -L "$PREVIEW_URL"`');
    expect(section).toContain('`summary`');
    expect(section).toContain('402 `key-budget-exhausted`');
    expect(section).toMatch(/needs a key with `deploys:write`, which is not granted by default/);
    // Codebase publishing is asynchronous: 202, then poll to a result.
    expect(section).toMatch(/answers `202` with `deployId`, `status: building` and a `poll` path/);
    expect(section).toMatch(/\/api\/v1\/deploys\/codebase\/\{deployId\}` every few seconds until `status` is `ready`/);
    expect(section).not.toMatch(/builds fresh and returns `deployId` and the public `url`/);
    expect(section).toContain('https://codebase.design/api/mcp');
    expect(section).toMatch(/Authorization: Bearer <key>/);
    expect(section).not.toMatch(/No published MCP server/);
    expect(section).toMatch(/claude\.ai and ChatGPT connectors need no key/);
    expect(section).not.toMatch(/OAuth-only connectors are not supported/);
    // x402 is described as what the server may answer, never as a promise.
    expect(section).toMatch(/`POST .*\/api\/v1\/builds` without credentials answers 402/i);
    expect(section).toMatch(/x402\.apiKey/);
    expect(section).not.toMatch(/first-class customers|agent plan/i);
  });

  it('never lists the removed chat page', async () => {
    expect(await (await getLlms()).text()).not.toContain('https://codebase.design/chat');
    const full = await (await getLlmsFull()).text();
    expect(full).not.toContain('https://codebase.design/chat');
    expect(full).not.toMatch(/^- \/chat$/m);
  });
});
