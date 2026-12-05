/**
 * ERC-8004 ("Trustless Agents") registration file for Codebase itself.
 *
 * The Identity Registry's `agentURI` resolves to this document; by
 * convention it is served at /.well-known/agent-card.json. It tells other
 * agents and registries what Codebase is and how to reach it (REST, MCP,
 * x402). The on-chain registration (`registrations`) is added once the
 * founder has minted the identity on Base; until then the card is still
 * valid and useful for discovery by URL. Spec:
 * https://eips.ethereum.org/EIPS/eip-8004#registration-v1
 */
import { MCP_AGENT_SCOPES, siteOrigin } from '@/lib/mcpOauthMetadata';

export const AGENT_CARD_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

export interface AgentRegistration {
  /** ERC-8004 agentId (ERC-721 tokenId) on that registry. */
  agentId: string;
  /** CAIP-10 account id of the Identity Registry, e.g. eip155:8453:0x… */
  agentRegistry: string;
}

export interface AgentCardOptions {
  origin?: string;
  /** Set when x402 is live in this deployment (NEXT_PUBLIC_X402_ENABLED). */
  x402Support?: boolean;
  registrations?: AgentRegistration[];
}

export function agentCard({
  origin = siteOrigin(),
  x402Support = false,
  registrations = [],
}: AgentCardOptions = {}) {
  return {
    type: AGENT_CARD_TYPE,
    name: 'Codebase',
    description:
      'Builds, previews, QA-tests and publishes web apps from a prompt. Agents start a build over REST or MCP, '
      + 'poll it to completion, hand back a live preview, request changes, export the source and publish — '
      + 'including Base mini apps (payments, social, game, mint recipes). Pay with x402 (USDC on Base; $1 buys '
      + 'credits for many builds) or use an API key.',
    image: `${origin}/icon-512.png`,
    services: [
      { name: 'web', endpoint: `${origin}/agents`, version: '1' },
      {
        name: 'MCP',
        endpoint: `${origin}/api/mcp`,
        version: '2025-06-18',
        // What a connected agent may do; OAuth (PKCE + DCR) or an API key.
        skills: ['start_build', 'build_status', 'preview', 'deploy', 'projects', 'gallery'],
        scopes: [...MCP_AGENT_SCOPES],
      },
      { name: 'web', endpoint: `${origin}/api-docs/json`, version: '3.1', skills: ['openapi'] },
      { name: 'web', endpoint: `${origin}/agents/skill.md`, version: '1', skills: ['skill-file'] },
      { name: 'web', endpoint: `${origin}/llms.txt`, version: '1', skills: ['llms-txt'] },
    ],
    x402Support,
    active: true,
    supportedTrust: ['reputation'],
    registrations,
  };
}

/** Reads deployment facts the card depends on. */
export function agentCardFromEnv(env: Record<string, string | undefined> = process.env) {
  const registrations: AgentRegistration[] = [];
  const agentId = env.NEXT_PUBLIC_ERC8004_AGENT_ID?.trim();
  const registry = env.NEXT_PUBLIC_ERC8004_REGISTRY?.trim();
  if (agentId && registry && /^\d+$/.test(agentId) && /^eip155:\d+:0x[0-9a-fA-F]{40}$/.test(registry)) {
    registrations.push({ agentId, agentRegistry: registry });
  }
  return agentCard({
    origin: siteOrigin(env),
    x402Support: ['1', 'true', 'yes', 'on'].includes(String(env.NEXT_PUBLIC_X402_ENABLED ?? '').trim().toLowerCase()),
    registrations,
  });
}
