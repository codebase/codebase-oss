/**
 * /.well-known/agent-card.json is Codebase's ERC-8004 registration file:
 * the document other agents and registries resolve to find our REST, MCP
 * and x402 surfaces. It must stay valid against the spec's shape and never
 * claim an on-chain registration or x402 support the deployment lacks.
 */
import { describe, expect, it } from 'vitest';
import { AGENT_CARD_TYPE, agentCard, agentCardFromEnv } from '@/lib/agentCard';
import { GET } from './.well-known/agent-card.json/route';

describe('agent card', () => {
  it('has the registration-v1 shape with our real surfaces', () => {
    const card = agentCard({ origin: 'https://codebase.design' });
    expect(card.type).toBe(AGENT_CARD_TYPE);
    expect(card.name).toBe('Codebase');
    expect(card.image).toBe('https://codebase.design/icon-512.png');
    const endpoints = card.services.map((s) => s.endpoint);
    expect(endpoints).toEqual(expect.arrayContaining([
      'https://codebase.design/agents',
      'https://codebase.design/api/mcp',
      'https://codebase.design/api-docs/json',
      'https://codebase.design/agents/skill.md',
      'https://codebase.design/llms.txt',
    ]));
    for (const s of card.services) expect(['web', 'A2A', 'MCP', 'OASF', 'ENS', 'DID', 'email']).toContain(s.name);
    expect(card.active).toBe(true);
    expect(card.supportedTrust).toEqual(['reputation']);
  });

  it('claims x402 and an on-chain registration only when the deployment has them', () => {
    const off = agentCardFromEnv({ NEXT_PUBLIC_APP_URL: 'https://codebase.design' });
    expect(off.x402Support).toBe(false);
    expect(off.registrations).toEqual([]);

    const on = agentCardFromEnv({
      NEXT_PUBLIC_APP_URL: 'https://codebase.design',
      NEXT_PUBLIC_X402_ENABLED: 'true',
      NEXT_PUBLIC_ERC8004_AGENT_ID: '42',
      NEXT_PUBLIC_ERC8004_REGISTRY: 'eip155:8453:0x1234567890abcdef1234567890abcdef12345678',
    });
    expect(on.x402Support).toBe(true);
    expect(on.registrations).toEqual([{ agentId: '42', agentRegistry: 'eip155:8453:0x1234567890abcdef1234567890abcdef12345678' }]);

    const malformed = agentCardFromEnv({ NEXT_PUBLIC_ERC8004_AGENT_ID: 'abc', NEXT_PUBLIC_ERC8004_REGISTRY: 'base:0x1' });
    expect(malformed.registrations).toEqual([]);
  });

  it('serves it as public cacheable JSON', async () => {
    const res = GET();
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    expect(res.headers.get('cache-control')).toMatch(/public/);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = await res.json();
    expect(body.type).toBe(AGENT_CARD_TYPE);
  });
});
