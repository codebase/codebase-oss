# @codebase/mcp-server

Thin MCP wrapper around the Codebase `/api/v1` HTTP API.

## Connect over MCP

Codebase hosts this server at `https://codebase.design/api/mcp` (Streamable HTTP,
stateless, JSON responses). Nothing to install: give your client the URL and
a Codebase API key, sent as `Authorization: Bearer <key>` or
`X-API-Key: <key>`. Create a key in Settings → API keys.

Claude Code:

```sh
claude mcp add --transport http codebase https://codebase.design/api/mcp \
  --header "Authorization: Bearer <key>"
```

Cursor (`~/.cursor/mcp.json`) and other clients that take a URL and headers:

```json
{
  "mcpServers": {
    "codebase": {
      "url": "https://codebase.design/api/mcp",
      "headers": { "Authorization": "Bearer <key>" }
    }
  }
}
```

Claude Desktop's config file launches local commands only, so bridge to the
hosted URL with `mcp-remote` (in `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "codebase": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://codebase.design/api/mcp",
               "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <key>" }
    }
  }
}
```

Every tool calls the matching `/api/v1` route with your key, so the key's
scopes apply per tool exactly as they do over REST: `builds:write` to start
or stop a build, `builds:read` for status and previews, `projects:read` for
projects and files, `deploys:write` / `gallery:write` to publish. Spending
limits, credit checks and rate limits are the REST ones. Pass
`idempotencyKey` to `codebase_start_build` when retrying so a repeat returns
the original build. A missing or invalid key gets `401` with a
`WWW-Authenticate: Bearer` challenge.

### claude.ai and ChatGPT connectors (OAuth)

Add a custom connector with the URL `https://codebase.design/api/mcp` and
leave any key or client fields empty. The connector discovers sign-in from
the endpoint's `401` (`WWW-Authenticate: Bearer resource_metadata=...`),
registers itself, and sends you to Codebase to approve it. The consent page
shows the app's name, where it will send you back, what it may do, and a
spending limit you choose.

A connected app gets `projects:read`, `builds:read` and `builds:write` only —
it can start and change builds, spending your credits, but never deploy,
publish, change billing or read chats. Builds it starts count against the
limit you chose, exactly like an API key's spending limit. Change the limit
or disconnect it under Settings → API keys → Connected apps; a disconnected
app loses access immediately.

For client authors, the flow is the MCP 2025-06-18 authorization profile:

- Protected Resource Metadata: `https://codebase.design/.well-known/oauth-protected-resource/api/mcp`
- Authorization Server Metadata: `https://codebase.design/.well-known/oauth-authorization-server`
- Registration (RFC 7591, public clients, `token_endpoint_auth_method: none`;
  `https` redirect URIs, or `http` on `localhost` / `127.0.0.1`):
  `POST https://codebase.design/api/oauth/register`
- Authorization (PKCE `S256` required, `resource=https://codebase.design/api/mcp`):
  `https://codebase.design/oauth/authorize`
- Token (authorization code and rotating refresh tokens):
  `POST https://codebase.design/api/oauth/token`

Access tokens last an hour and are issued for this MCP endpoint (audience
`https://codebase.design/api/mcp`); the endpoint refuses tokens issued for
anything else, including first-party CLI tokens.

## Stdio

Stdio is the default transport for local MCP clients:

```sh
CODEBASE_BASE_URL=https://codebase.design \
CODEBASE_ACCESS_TOKEN=oauth-access-token \
npx @codebase/mcp-server
```

`CODEBASE_API_KEY` can be used instead of `CODEBASE_ACCESS_TOKEN`.

## Handing a build to a human

`codebase_get_build_status`, `codebase_get_build_preview` and
`codebase_get_project` return the API's handoff fields and add a second text
block summarizing them:

- `previewUrl`: private preview link on the project's own origin. It carries a
  short-lived token (`previewExpiresAt`); poll again for a fresh link. Only
  returned to the project owner's key with `builds:read`.
- `workspaceUrl`: the project in the Codebase workspace.
- `sourceUrl`: zip of the source, downloadable with the same key.
- `failure`: `{ code, message, retryable }` when the build did not succeed.

Building never publishes. `codebase_deploy` needs a key with `deploys:write`
and `codebase_publish` needs `gallery:write`; neither is granted by default.
A Codebase-hosted `codebase_deploy` returns `{ deployId, status: "building", poll }`
straight away; poll `codebase_get_deploy_status` until `ready` (with `url`) or
`error` (with `code` and `message`).

## Streamable HTTP

HTTP mode is opt-in:

```sh
CODEBASE_MCP_TRANSPORT=http \
CODEBASE_MCP_HOST=127.0.0.1 \
CODEBASE_MCP_PORT=3002 \
CODEBASE_BASE_URL=http://127.0.0.1:3001 \
npx @codebase/mcp-server
```

The MCP endpoint is `POST /mcp`; `GET /health` provides a process health
check. Every MCP request must include either `Authorization: Bearer ...` or
`X-API-Key: ...`. HTTP mode forwards those request credentials to `/api/v1`
and does not use process-level API credentials.

The built-in HTTP listener is a deployment target, not a public edge. Production
deployments still need gateway TLS, rate limiting, and access controls.

## Container

The root Compose file includes an opt-in, loopback-only MCP service:

```sh
docker compose --profile mcp up -d --build mcp-server
curl --fail http://127.0.0.1:${CODEBASE_MCP_DOCKER_PORT:-3012}/health
```

The container listens on port `3002`; Compose publishes it to loopback port
`3012` by default so it stays clear of the production Next.js port `3002`.
Override the host port with `CODEBASE_MCP_DOCKER_PORT`.

`CODEBASE_BASE_URL` defaults to the host backend on port `3001` and can be
overridden with `CODEBASE_MCP_BASE_URL`. When the backend also runs in Compose,
set `CODEBASE_MCP_BASE_URL=http://backend:3001` and activate the `infra` and
`app` profiles. The service deliberately does not set `CODEBASE_API_KEY` or
`CODEBASE_ACCESS_TOKEN`: HTTP requests must provide their own Bearer token or
`X-API-Key`.

See `.settings/runbooks/mcp-server.md` for health checks, rollback, and the
remaining public-edge release gates.
