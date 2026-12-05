import { afterEach, describe, expect, it } from 'vitest';

import { GET as protectedResourceRoot } from '@/app/.well-known/oauth-protected-resource/route';
import { GET as protectedResourceMcp } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { GET as authorizationServer } from '@/app/.well-known/oauth-authorization-server/route';
import { MCP_AGENT_SCOPES, siteOrigin } from './mcpOauthMetadata';
// eslint-disable-next-line import/no-restricted-paths -- Test-only parity check; not imported by the app.
import { MCP_AGENT_SCOPES as BACKEND_SCOPES, mcpResource, mcpResourceMetadataUrl } from '../backend/lib/mcpOauth.js';

const original = process.env.NEXT_PUBLIC_APP_URL;
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = original;
});

describe('MCP OAuth discovery documents', () => {
  it('describe https://codebase.design/api/mcp as a protected resource at both paths', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://codebase.design';
    for (const handler of [protectedResourceRoot, protectedResourceMcp]) {
      const res = handler();
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.json()).toEqual(expect.objectContaining({
        resource: 'https://codebase.design/api/mcp',
        authorization_servers: ['https://codebase.design'],
        scopes_supported: ['projects:read', 'builds:read', 'builds:write'],
        bearer_methods_supported: ['header'],
      }));
    }
  });

  it('publish authorization server metadata whose endpoints the edge routes', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://codebase.design/';
    const body = await authorizationServer().json();
    expect(body).toMatchObject({
      issuer: 'https://codebase.design',
      // The consent page is a Next page; the rest reach Express through /api.
      authorization_endpoint: 'https://codebase.design/oauth/authorize',
      token_endpoint: 'https://codebase.design/api/oauth/token',
      registration_endpoint: 'https://codebase.design/api/oauth/register',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
    });
    expect(body.scopes_supported).not.toContain('deploys:write');
  });

  it('agree with the backend on scopes, resource and metadata URL', () => {
    const env = { NEXT_PUBLIC_APP_URL: 'https://codebase.design' } as unknown as NodeJS.ProcessEnv;
    expect([...MCP_AGENT_SCOPES]).toEqual([...BACKEND_SCOPES]);
    expect(`${siteOrigin(env)}/api/mcp`).toBe(mcpResource(env));
    expect(`${siteOrigin(env)}/.well-known/oauth-protected-resource/api/mcp`).toBe(mcpResourceMetadataUrl(env));
  });
});
