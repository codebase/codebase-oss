'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ReferralConfig,
  ReferralEvent,
  ReferralGraph,
  Reward,
  Stats,
} from './types';

const BASE = '/api/referrals';
const EVENTS_LIMIT = 50;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    const message = (detail && typeof detail.error === 'string') ? detail.error : `HTTP ${res.status}`;
    const err = new Error(message);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

export const referralsKeys = {
  all: ['referrals'] as const,
  stats: (userId?: string) => ['referrals', 'stats', userId ?? null] as const,
  events: (userId?: string) => ['referrals', 'events', userId ?? null] as const,
  rewards: (userId?: string) => ['referrals', 'rewards', userId ?? null] as const,
  graph: (userId?: string) => ['referrals', 'graph', userId ?? null] as const,
  config: () => ['referrals', 'config'] as const,
};

export function useReferralStats(userId: string | undefined) {
  return useQuery({
    queryKey: referralsKeys.stats(userId),
    queryFn: () => fetchJson<Stats>(`${BASE}/me?userId=${encodeURIComponent(userId!)}`),
    enabled: !!userId,
  });
}

export function useReferralEvents(userId: string | undefined) {
  return useQuery({
    queryKey: referralsKeys.events(userId),
    queryFn: async () => {
      const data = await fetchJson<{ events?: ReferralEvent[] }>(
        `${BASE}/me/events?limit=${EVENTS_LIMIT}&userId=${encodeURIComponent(userId!)}`,
      );
      return data.events ?? [];
    },
    enabled: !!userId,
  });
}

export function useReferralRewards(userId: string | undefined) {
  return useQuery({
    queryKey: referralsKeys.rewards(userId),
    queryFn: async () => {
      const data = await fetchJson<{ rewards?: Reward[] }>(
        `${BASE}/me/rewards?userId=${encodeURIComponent(userId!)}`,
      );
      return data.rewards ?? [];
    },
    enabled: !!userId,
  });
}

export function useReferralGraph(userId: string | undefined) {
  return useQuery({
    queryKey: referralsKeys.graph(userId),
    queryFn: () => fetchJson<ReferralGraph>(`${BASE}/me/graph?userId=${encodeURIComponent(userId!)}`),
    enabled: !!userId,
  });
}

export function useReferralConfig() {
  return useQuery({
    queryKey: referralsKeys.config(),
    queryFn: () => fetchJson<ReferralConfig>(`${BASE}/config`),
    staleTime: 5 * 60_000,
  });
}

export function useClaimCode(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string | undefined) =>
      fetchJson<{ code: string }>(`${BASE}/me/code?userId=${encodeURIComponent(userId!)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: referralsKeys.stats(userId) });
      qc.invalidateQueries({ queryKey: referralsKeys.events(userId) });
    },
  });
}
