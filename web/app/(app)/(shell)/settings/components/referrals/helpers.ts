import type { Reward, TierDef, Translator } from './types';

export function eventColor(type: string): string {
  switch (type) {
    case 'click': return 'blue';
    case 'signup': return 'violet';
    case 'conversion': return 'green';
    case 'hosting': return 'orange';
    default: return 'gray';
  }
}

export function rewardColor(type: string): string {
  switch (type) {
    case 'conversion': return 'green';
    case 'hosting': return 'orange';
    case 'tier_bonus': return 'yellow';
    default: return 'gray';
  }
}

export function stageColor(stage: string): string {
  switch (stage) {
    case 'hosting': return 'orange';
    case 'conversion': return 'green';
    case 'signup': return 'violet';
    case 'click': return 'blue';
    default: return 'gray';
  }
}

export function stageLabel(stage: string, t: Translator): string {
  switch (stage) {
    case 'click': return t('stages.click');
    case 'signup': return t('stages.signup');
    case 'conversion': return t('stages.conversion');
    case 'hosting': return t('stages.hosting');
    default: return stage;
  }
}

export function eventLabel(type: string, t: Translator): string {
  switch (type) {
    case 'click': return t('stages.click');
    case 'signup': return t('stages.signup');
    case 'conversion': return t('stages.conversion');
    case 'hosting': return t('stages.hosting');
    default: return type;
  }
}

export function rewardLabel(reward: Reward, t: Translator): string {
  if (reward.rewardType === 'tier_bonus') {
    return t('rewards.types.tierBonus', { tier: reward.tier ?? '' });
  }
  if (reward.rewardType === 'conversion') return t('stages.conversion');
  if (reward.rewardType === 'hosting') return t('stages.hosting');
  return reward.rewardType;
}

export function tierKey(tier: TierDef): string | null {
  switch (tier.threshold) {
    case 1: return 'referrer';
    case 5: return 'connector';
    case 50: return 'superReferrer';
    case 500: return 'communityBuilder';
    case 5000: return 'foundingPartner';
    default: return null;
  }
}

export function timeAgo(ts: number, locale: string): string {
  const seconds = Math.floor((Date.now() - ts) / 1000);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (seconds < 60) return formatter.format(-seconds, 'second');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return formatter.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return formatter.format(-hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 30) return formatter.format(-days, 'day');
  return new Date(ts).toLocaleDateString(locale);
}

export const FALLBACK_TIERS: TierDef[] = [
  { threshold: 1, bonusCredits: 100, label: 'referrer' },
  { threshold: 5, bonusCredits: 500, label: 'connector' },
  { threshold: 50, bonusCredits: 10_000, label: 'superReferrer' },
  { threshold: 500, bonusCredits: 150_000, label: 'communityBuilder' },
  { threshold: 5000, bonusCredits: 2_000_000, label: 'foundingPartner' },
];
