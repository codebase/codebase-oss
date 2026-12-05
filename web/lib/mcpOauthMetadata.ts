/**
 * OAuth discovery documents for MCP connectors (claude.ai, ChatGPT).
 *
 * The hosted MCP endpoint's 401 names the Protected Resource Metadata
 * (RFC 9728); that names this origin as the authorization server, whose
 * metadata (RFC 8414) lists the endpoints. The frontends answer the site
 * root — and not every frontend host runs a backend — so these documents are
 * generated here from constants rather than proxied. The endpoints they point
 * to live under /api, which the edge sends to the backend
 * (backend/routes/mcpOauth.js); the consent page is /oauth/authorize.
 *
 * Keep the scope list in step with backend/lib/mcpOauth.js (a test checks it).
 */

export const MCP_AGENT_SCOPES = ['projects:read', 'builds:read', 'builds:write'] as const;

/** The public site origin, e.g. https://codebase.design. */
export function siteOrigin(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.NEXT_PUBLIC_APP_URL || env.NEXTAUTH_URL || 'https://codebase.design').trim();
  return raw.replace(/\/+$/, '');
}

export function protectedResourceMetadata(origin = siteOrigin()) {
  return {
    resource: `${origin}/api/mcp`,
    authorization_servers: [origin],
    scopes_supported: [...MCP_AGENT_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Codebase',
    resource_documentation: `${origin}/agents`,
  };
}

export function authorizationServerMetadata(origin = siteOrigin()) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    scopes_supported: [...MCP_AGENT_SCOPES],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${origin}/agents`,
  };
}

/** Public, cacheable, readable from any origin (browser-based MCP clients). */
export function metadataResponse(body: object): Response {
  return Response.json(body, {
    headers: {
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=3600',
    },
  });
}
