import { NextResponse } from 'next/server';
import { agentCardFromEnv } from '@/lib/agentCard';

// ERC-8004 registration file: how other agents and registries discover
// Codebase (REST, MCP, x402). Public and cacheable; no per-request state.
export const dynamic = 'force-static';

export function GET() {
  return NextResponse.json(agentCardFromEnv(), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600, stale-while-revalidate=86400',
      'access-control-allow-origin': '*',
    },
  });
}
