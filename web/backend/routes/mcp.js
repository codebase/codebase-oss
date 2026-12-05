/**
 * Hosted MCP endpoint — public URL https://codebase.design/api/mcp.
 *
 * Agents paste this URL and their API key into Claude, Cursor or ChatGPT;
 * nothing is installed. OAuth-only connectors (claude.ai, ChatGPT) follow the
 * 401 challenge to sign in instead (routes/mcpOauth.js). Streamable HTTP in stateless mode: every POST gets a
 * fresh McpServer and transport, and answers with plain JSON.
 *
 * The tools are the ones @codebase/mcp-server ships (shared through its
 * register.js). Each tool calls this backend's own /api/v1 route over
 * loopback with the caller's key, so key verification, per-route scopes,
 * per-key budgets, credit checks, Idempotency-Key and owner-only preview
 * tokens are enforced by exactly the code a REST caller hits. The caller's
 * address is forwarded so the REST rate limits bucket them as they would a
 * direct call.
 */
import net from 'node:net';
import { Router } from 'express';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as z from 'zod/v4';
import { createApiClient } from '../../mcp-server/src/client.js';
import { registerCodebaseTools } from '../../mcp-server/src/register.js';
import { requireApiKey } from '../middleware/apiKeyAuth.js';
import { verifySignedJWT } from './oauth.js';
import { isMcpResource, mcpResourceMetadataUrl } from '../lib/mcpOauth.js';
import { clientIp } from '../lib/clientIp.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('HostedMcp');
const router = Router();

// codebase.design/api/mcp reaches Express as /mcp: the edge strips /api from
// everything but /api/v1. /api/mcp is the direct-to-backend and dev form.
export const MCP_PATHS = ['/api/mcp', '/mcp'];

// RFC 9728: the challenge names the Protected Resource Metadata, which is how
// OAuth-only clients (claude.ai, ChatGPT connectors) find the authorization
// server and start the sign-in flow.
const challenge = (error) => [
  'Bearer realm="codebase"',
  `resource_metadata="${mcpResourceMetadataUrl()}"`,
  ...(error ? [`error="${error}"`] : []),
].join(', ');

function sendRpcError(res, status, code, message) {
  return res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

/** The key from `Authorization: Bearer <key>` or `X-API-Key: <key>`. */
export function mcpCredential(headers = {}) {
  const apiKey = headers['x-api-key'];
  if (typeof apiKey === 'string' && apiKey.trim()) return apiKey.trim();
  const match = String(headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() || null : null;
}

/**
 * The REST key check, with an RFC 6750 challenge on 401. requireApiKey reads
 * opaque keys only from X-API-Key (and accepts OAuth JWTs there too), so a
 * Bearer credential is presented to it — and to every loopback call — that way.
 *
 * API keys work as before. An OAuth access token must have been issued for
 * this resource: a connector token (audience /api/mcp, checked against its
 * grant by requireApiKey). First-party CLI tokens carry no audience and are
 * refused here, as the MCP authorization spec requires.
 */
function authenticate(req, res, next) {
  const credential = mcpCredential(req.headers);
  if (!credential) {
    res.setHeader('WWW-Authenticate', challenge());
    return res.status(401).json({
      error: 'Authorization required. Connect with OAuth, or send Authorization: Bearer <API key>.',
    });
  }
  const claims = verifySignedJWT(credential);
  if (claims && !isMcpResource(claims.aud)) {
    res.setHeader('WWW-Authenticate', challenge('invalid_token'));
    return res.status(401).json({ error: 'invalid_token', error_description: 'Token was not issued for this MCP server' });
  }
  req.headers['x-api-key'] = credential;
  req.mcpCredential = credential;

  const status = res.status.bind(res);
  res.status = (code) => {
    if (code === 401) res.setHeader('WWW-Authenticate', challenge('invalid_token'));
    return status(code);
  };
  return requireApiKey()(req, res, (err) => {
    res.status = status;
    next(err);
  });
}

/** Where this process serves /api/v1: the address the request came in on. */
export function internalApiBase(req, env = process.env) {
  const configured = String(env.MCP_INTERNAL_API_BASE || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  let address = req.socket?.localAddress || '127.0.0.1';
  const mapped = address.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) address = mapped[1];
  if (address === '0.0.0.0' || address === '::') address = '127.0.0.1';
  const host = net.isIPv6(address) ? `[${address}]` : address;
  return `http://${host}:${req.socket?.localPort}`;
}

function apiClientFor(req) {
  const headers = { 'x-forwarded-for': clientIp(req) };
  if (req.correlationId) headers['x-correlation-id'] = req.correlationId;
  return createApiClient({
    baseUrl: internalApiBase(req),
    apiKey: req.mcpCredential,
    headers,
  });
}

// Stateless: no standalone SSE stream to open and no session to delete.
router.all(MCP_PATHS, (req, res, next) => {
  if (req.method === 'POST') return next();
  res.setHeader('Allow', 'POST');
  return sendRpcError(res, 405, -32000, 'Method not allowed. This endpoint is stateless; POST JSON-RPC messages.');
});

router.post(MCP_PATHS, authenticate, async (req, res) => {
  const server = registerCodebaseTools(
    new McpServer({ name: 'codebase', version: '0.1.0' }, {
      capabilities: { logging: {} },
      maxToolInputElements: 10_000,
    }),
    apiClientFor(req),
    { z, ResourceTemplate },
  );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    void Promise.allSettled([transport.close(), server.close()]);
  };
  res.once('close', close);

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    log.error('Hosted MCP request failed', { error: err.message });
    close();
    if (!res.headersSent) sendRpcError(res, 500, -32603, 'Internal server error');
  }
});

export default router;
