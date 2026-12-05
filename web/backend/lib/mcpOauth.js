/**
 * OAuth for MCP connectors (claude.ai, ChatGPT): shared constants.
 *
 * Connectors discover us from the hosted MCP endpoint's 401 challenge
 * (RFC 9728), register themselves (RFC 7591), and run the authorization-code
 * flow with PKCE against the resource https://codebase.design/api/mcp
 * (RFC 8707). Their access tokens carry that resource as `aud` and name the
 * grant (`gid`) they were issued under. A grant is an apiKeys row with
 * `oauthClientId` set, so it lists, revokes and carries a spending limit
 * exactly like an owner-made API key.
 *
 * The Next.js frontend serves the discovery documents (lib/mcpOauthMetadata.ts)
 * from the same origin and scope list; keep the two in step.
 */

// Registered connectors may ask for these and nothing else: read projects,
// read and start/change builds. Never deploys, gallery, billing, chat, admin.
export const MCP_AGENT_SCOPES = Object.freeze(['projects:read', 'builds:read', 'builds:write']);

// The MCP endpoint itself (both edge forms) and the /api/v1 routes its
// tools call. A connector token is refused
// everywhere else — notably /api/v1/inference/chat, which builds:write would
// otherwise open without going through the grant's build spending limit.
export const CONNECTOR_API_PREFIXES = Object.freeze([
  '/api/mcp', '/mcp',
  '/api/v1/builds', '/api/v1/projects', '/api/v1/whoami', '/api/v1/health', '/api/v1/models',
  '/api/v1/credits', '/api/v1/gallery', '/api/v1/deploys',
]);

/** Whether a connector token may be used on this request path. */
export function isConnectorApiPath(rawPath) {
  const path = String(rawPath || '').split('?')[0];
  return CONNECTOR_API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

// Grant rows are apiKeys rows; the prefix marks them (API keys are cb_live_/cb_test_).
export const GRANT_PREFIX_TAG = 'cb_mcp_';

/** The public site origin, e.g. https://codebase.design. */
export function publicOrigin(env = process.env) {
  const raw = String(env.NEXT_PUBLIC_APP_URL || env.NEXTAUTH_URL || 'https://codebase.design').trim();
  return raw.replace(/\/+$/, '');
}

/** The protected resource (RFC 8707 / RFC 9728 `resource`) connectors get tokens for. */
export function mcpResource(env = process.env) {
  return `${publicOrigin(env)}/api/mcp`;
}

/** Where the Protected Resource Metadata document for /api/mcp is served. */
export function mcpResourceMetadataUrl(env = process.env) {
  return `${publicOrigin(env)}/.well-known/oauth-protected-resource/api/mcp`;
}

/** A requested resource matches ours, ignoring a trailing slash. */
export function isMcpResource(candidate, env = process.env) {
  if (typeof candidate !== 'string' || !candidate) return false;
  return candidate.replace(/\/+$/, '') === mcpResource(env);
}
