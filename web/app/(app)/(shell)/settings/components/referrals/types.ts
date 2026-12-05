export interface TierDef {
  threshold: number;
  bonusCredits: number;
  label: string;
}

export interface Stats {
  code: string | null;
  clicks: number;
  signups: number;
  conversions: number;
  hostings: number;
  tier: TierDef | null;
  nextTier: TierDef | null;
}

export interface ReferralEvent {
  _id: string;
  eventType: string;
  timestamp: number;
  code: string;
  metadata?: Record<string, unknown>;
}

export interface Reward {
  _id: string;
  rewardType: string;
  creditsGranted: number;
  grantedAt: number;
  tier?: number;
  deferredUntil?: number;
  paidOut?: boolean;
}

export interface ReferralConfig {
  tiers: TierDef[];
  conversionReward: number;
  hostingReward: number;
  attributionWindowDays: number;
  vestingDays: number;
}

export interface GraphNode {
  id: string;
  label: string;
  stage: string;
  joinedAt?: number;
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface ReferralGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type Translator = (key: string, values?: Record<string, string | number>) => string;
