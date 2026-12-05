import { notFound } from 'next/navigation';
import { SettingsPageClient } from '../components/SettingsPageClient';

const BASE_TABS = new Set(['profile', 'development', 'billing', 'security', 'invites', 'team', 'usage', 'notifications', 'privacy', 'api-keys', 'credentials', 'webhooks', 'domains', 'legal']);
const AFFILIATE_ENABLED = process.env.NEXT_PUBLIC_AFFILIATE_ENABLED === 'true';

export default async function SettingsTabPage({
  params,
}: {
  params: Promise<{ tab: string }>;
}) {
  const { tab } = await params;

  if (!BASE_TABS.has(tab) && !(tab === 'referrals' && AFFILIATE_ENABLED)) {
    notFound();
  }

  return <SettingsPageClient tab={tab as 'profile' | 'development' | 'billing' | 'security' | 'invites' | 'team' | 'usage' | 'notifications' | 'privacy' | 'api-keys' | 'credentials' | 'webhooks' | 'domains' | 'referrals' | 'legal'} />;
}
