'use client';

import { Box, Stack, Text, UnstyledButton, useMantineColorScheme } from '@mantine/core';
import {
  IconBolt,
  IconChartBar,
  IconCoin,
  IconFileExport,
  IconGift,
  IconKey,
  IconLock,
  IconMailCog,
  IconPlugConnected,
  IconScale,
  IconShield,
  IconTicket,
  IconUser,
  IconUsers,
  IconWorld,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

const ALL_TABS = [
  { value: 'profile', icon: IconUser },
  { value: 'development', icon: IconBolt },
  { value: 'billing', icon: IconCoin },
  { value: 'security', icon: IconShield },
  { value: 'invites', icon: IconTicket },
  { value: 'team', icon: IconUsers },
  { value: 'usage', icon: IconChartBar },
  { value: 'notifications', icon: IconMailCog },
  { value: 'privacy', icon: IconFileExport },
  { value: 'api-keys', icon: IconKey },
  { value: 'credentials', icon: IconLock },
  { value: 'webhooks', icon: IconPlugConnected },
  { value: 'domains', icon: IconWorld },
  { value: 'referrals', icon: IconGift },
  { value: 'legal', icon: IconScale },
];

const AFFILIATE_ENABLED = process.env.NEXT_PUBLIC_AFFILIATE_ENABLED === 'true';
const TABS = AFFILIATE_ENABLED
  ? ALL_TABS
  : ALL_TABS.filter((t) => t.value !== 'referrals');

/**
 * Vertical settings sub-menu, styled to match the folder pane on /projects.
 * Each tab's description rides along as the native tooltip — the active tab's
 * description is already rendered as the page subtitle.
 */
export function SettingsTabNav({
  activeTab,
  onNavigate,
  showHeading = true,
}: {
  activeTab: string;
  onNavigate?: () => void;
  showHeading?: boolean;
}) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('settings.tabs');
  const tCommon = useTranslations('common');
  const isDark = colorScheme === 'dark';

  const activeBg = isDark ? 'rgba(59,130,246,0.12)' : 'rgba(37,99,235,0.08)';
  const hoverBg = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
  const activeColor = isDark ? '#60a5fa' : '#2563eb';
  const restColor = isDark ? '#ccc' : '#333';

  return (
    <Box component="nav" aria-label={tCommon('settings')}>
      {showHeading && (
        <Text
          size="xs"
          c="dimmed"
          fw={700}
          mb={12}
          px={10}
          style={{ textTransform: 'uppercase', letterSpacing: 1 }}
        >
          {tCommon('settings')}
        </Text>
      )}

      <Stack gap={2}>
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.value === activeTab;
          const title = t(`${tab.value}.title`);
          const description = t(`${tab.value}.description`);

          return (
            <UnstyledButton
              key={tab.value}
              component={Link}
              href={`/settings/${tab.value}`}
              title={description}
              aria-current={active ? 'page' : undefined}
              onClick={onNavigate}
              onMouseEnter={(e: React.MouseEvent<HTMLAnchorElement>) => {
                if (active) return;
                e.currentTarget.style.backgroundColor = hoverBg;
              }}
              onMouseLeave={(e: React.MouseEvent<HTMLAnchorElement>) => {
                if (active) return;
                e.currentTarget.style.backgroundColor = 'transparent';
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                width: '100%',
                padding: '7px 10px',
                borderRadius: 6,
                backgroundColor: active ? activeBg : 'transparent',
                color: active ? activeColor : restColor,
                transition: 'all 0.12s ease',
              }}
            >
              <Icon size={16} style={{ flexShrink: 0, opacity: active ? 1 : 0.6 }} />
              <Text size="sm" fw={active ? 600 : 400} truncate style={{ flex: 1 }}>
                {title}
              </Text>
            </UnstyledButton>
          );
        })}
      </Stack>
    </Box>
  );
}
