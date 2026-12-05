# Publishing the hosted MCP server to the official MCP Registry

`server.json` in this directory describes the hosted endpoint
(`https://codebase.design/api/mcp`, Streamable HTTP) for the official registry
at `registry.modelcontextprotocol.io`. Publishing is a one-time operator step;
re-run it whenever `version` changes.

## Namespace

The name `design.codebase/codebase` uses domain-based authentication, so the
publisher must prove control of `codebase.design` with a DNS TXT record **on
the apex** (not a selector subdomain). The key stays with the operator; it is
never committed.

```bash
# One-time key (OpenSSL ≥ 3.0 — macOS ships LibreSSL; use `brew install openssl` or Linux)
openssl genpkey -algorithm Ed25519 -out ~/.config/codebase/mcp-registry-key.pem
PUBLIC_KEY="$(openssl pkey -in ~/.config/codebase/mcp-registry-key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "codebase.design. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
# → add that TXT record at the apex in Cloudflare DNS; remove any older MCPv1 record.
```

## Publish

```bash
# mcp-publisher: https://github.com/modelcontextprotocol/registry/releases
cd web/mcp-server
mcp-publisher login dns --domain codebase.design --private-key "$(openssl pkey -in ~/.config/codebase/mcp-registry-key.pem -outform DER | tail -c 32 | xxd -p -c 64)"
mcp-publisher publish
```

The remote must be publicly reachable at the URL in `server.json`; the
registry fetches it. Connectors that need OAuth discover it from
`/.well-known/oauth-protected-resource` (already served).

## Related discovery surfaces

- `/.well-known/agent-card.json` — ERC-8004 registration file (web/lib/agentCard.ts).
- `/agents/skill.md`, `/llms.txt`, `/api-docs/json` — human/agent docs and OpenAPI.
- x402 Bazaar discovery is declared on `POST /api/v1/builds` once `X402_ENABLED` is on.
