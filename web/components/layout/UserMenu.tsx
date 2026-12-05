'use client';

import {
  Menu,
  Modal,
  ActionIcon,
  Text,
  Divider,
  Group,
  Stack,
  Loader,
  SegmentedControl,
  Button,
  Progress,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useBreakpoint } from '@/lib/hooks';
import {
  IconUser,
  IconFolder,
  IconSettings,
  IconCoin,
  IconLogout,
  IconBrandGoogle,
  IconBrandGithub,
  IconBrandDiscord,
  IconWallet,
  IconSun,
  IconMoon,
  IconDeviceDesktop,
  IconBook2,
  IconMessageCircle,
  IconExternalLink,
  IconBolt,
  IconKey,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { signInWithGoogle, signInWithGitHub, signInWithDiscord, logout } from '@/lib/auth-client';
import { trpc } from '@/lib/trpc';
import { useConvexBalance } from '@/lib/hooks/useConvex';
import { useQuery } from 'convex/react';
import { usePathname } from 'next/navigation';
import { routeNeedsConvex } from '@/lib/routing/convexRoutes';
import { DISCORD_URL, contactMailto } from '@/lib/publicUrls';
import { api } from '@/convex/_generated/api';
import { getBackendAuthToken } from '@/lib/backendAuth';
import { getBackendHttpBase } from '@/lib/backend';
import type { ReactNode } from 'react';
import {
  creditUsageForDisplay,
  normalizeCreditBalanceForDisplay,
  preferredCreditBalanceSource,
  type RawCreditBalance,
} from './userMenuUsage';

function MenuLink({ href, icon, label, external }: { href: string; icon: ReactNode; label: string; external?: boolean }) {
  if (external) {
    return (
      <Menu.Item
        component="a"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        leftSection={icon}
        rightSection={<IconExternalLink size={12} style={{ opacity: 0.4 }} />}
        style={{ borderRadius: 6 }}
      >
        {label}
      </Menu.Item>
    );
  }

  return (
    <Menu.Item
      component={Link}
      href={href}
      leftSection={icon}
      style={{ borderRadius: 6 }}
    >
      {label}
    </Menu.Item>
  );
}

/**
 * UserMenu reads Convex account settings, but ConvexClientProvider only
 * mounts a client on routeNeedsConvex paths — rendering this on a marketing
 * page crashes SSR (post-merge deploy rollback #2). Gate at a wrapper so the
 * hooks only run where the provider exists.
 */
export function UserMenu() {
  const pathnameForGate = usePathname();
  if (!routeNeedsConvex(pathnameForGate)) return null;
  return <UserMenuInner />;
}

function UserMenuInner() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const { data: session, status } = useSession();
  const isAuthenticated = status === 'authenticated';
  const checkingAuth = status === 'loading';
  const [loggingOut, setLoggingOut] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const { rawIsMobile } = useBreakpoint();
  const [signInOpened, { open: openSignIn, close: closeSignIn }] = useDisclosure(false);

  const userId = session?.user?.id || session?.user?.email || null;
  const userName = session?.user?.name || session?.user?.email || '';
  const userEmail = session?.user?.email || '';
  const accountSettings = useQuery(api.accountSettings.get, userId ? { externalId: userId } : 'skip');

  // Fetch credits — prefer Convex (reactive) over tRPC (polling)
  const convexBalance = useConvexBalance(userId ?? undefined);
  const { data: creditsData, isLoading: loadingCredits } = trpc.credits.balance.useQuery(
    undefined,
    { enabled: !!userId && !convexBalance, retry: false },
  );

  // Account settings and billing must describe the same authenticated account.
  // Prefer that payload so the menu cannot say Free while Settings says Pro;
  // retain the narrower balance endpoints as rolling-deploy fallbacks.
  const balanceSource = preferredCreditBalanceSource(
    accountSettings?.billing as RawCreditBalance | undefined,
    convexBalance,
    creditsData as RawCreditBalance | undefined,
  );
  const credits = balanceSource
    ? normalizeCreditBalanceForDisplay(balanceSource as RawCreditBalance)
    : null;

  // Usage meter — used vs cycle allowance, % and days-to-reset, color by pressure.
  const usage = credits ? creditUsageForDisplay(credits) : null;
  const isPaidPlan = credits?.plan.toLowerCase() !== 'free';

  const handleLogout = async () => {
    setLoggingOut(true);
    logout();
  };

  const openWalletLogin = () => {
    window.location.href = '/login';
  };

  const handleThemeChange = async (value: string) => {
    if (!userId || !accountSettings?.preferences) return;

    if (value === 'light') setColorScheme('light');
    else if (value === 'dark') setColorScheme('dark');
    else setColorScheme('auto');

    setSavingTheme(true);
    try {
      const token = await getBackendAuthToken();
      const response = await fetch(`${getBackendHttpBase()}/api/settings/preferences`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          ...accountSettings.preferences,
          chatPosition: accountSettings.preferences.chatPosition === 'right' ? 'right' : 'left',
          theme: value as 'light' | 'dark' | 'system',
        }),
      });
      if (!response.ok) {
        throw new Error(await response.text().catch(() => `preferences update failed (${response.status})`));
      }
    } finally {
      setSavingTheme(false);
    }
  };

  const themeValue = colorScheme === 'dark' ? 'dark' : colorScheme === 'light' ? 'light' : 'system';

  if (checkingAuth) return null;

  // ─── Unauthenticated state ─────────────────────────────────────────
  if (!isAuthenticated) {
    if (rawIsMobile) {
      return (
        <>
          <ActionIcon
            size={32}
            radius="xl"
            variant="subtle"
            color="gray"
            onClick={openSignIn}
            aria-label="Sign in"
          >
            <IconUser size={16} />
          </ActionIcon>
          <Modal
            opened={signInOpened}
            onClose={closeSignIn}
            title="Sign in to Codebase"
            centered
            size="xs"
            radius="lg"
            overlayProps={{ backgroundOpacity: 0.6, blur: 3 }}
            styles={{
              content: {
                backgroundColor: isDark ? '#141414' : '#fff',
                border: `1px solid ${isDark ? '#2a2a2a' : '#e5e5e5'}`,
              },
              header: {
                backgroundColor: isDark ? '#141414' : '#fff',
                borderBottom: `1px solid ${isDark ? '#1e1e1e' : '#f0f0f0'}`,
              },
              title: { fontWeight: 600, fontSize: 14 },
            }}
          >
            <Stack gap="xs" pt={4}>
              <Button
                variant="default"
                size="md"
                fullWidth
                leftSection={<IconBrandGoogle size={18} />}
                onClick={() => { closeSignIn(); signInWithGoogle('/workspace'); }}
              >
                Continue with Google
              </Button>
              <Button
                variant="default"
                size="md"
                fullWidth
                leftSection={<IconBrandGithub size={18} />}
                onClick={() => { closeSignIn(); signInWithGitHub('/workspace'); }}
              >
                Continue with GitHub
              </Button>
              <Button
                variant="default"
                size="md"
                fullWidth
                leftSection={<IconBrandDiscord size={18} />}
                onClick={() => { closeSignIn(); signInWithDiscord('/workspace'); }}
              >
                Continue with Discord
              </Button>
              <Divider label="or" labelPosition="center" my={4} />
              <Button
                variant="default"
                size="md"
                fullWidth
                leftSection={<IconWallet size={18} />}
                onClick={() => { closeSignIn(); openWalletLogin(); }}
              >
                Connect Wallet
              </Button>
            </Stack>
          </Modal>
        </>
      );
    }

    return (
      <Menu shadow="xl" width={260} position="bottom-end">
        <Menu.Target>
          <Button
            size="compact-sm"
            radius="xl"
            variant="subtle"
            color="gray"
            leftSection={<IconUser size={16} />}
          >
            Sign in
          </Button>
        </Menu.Target>
        <Menu.Dropdown style={{
          backgroundColor: isDark ? '#141414' : '#fff',
          border: `1px solid ${isDark ? '#2a2a2a' : '#e5e5e5'}`,
          borderRadius: 12,
        }}>
          <div style={{ padding: 12 }}>
            <Text size="sm" fw={600} mb="xs">Sign in to Codebase</Text>
            <Stack gap="xs">
              <Menu.Item
                leftSection={<IconBrandGoogle size={16} />}
                onClick={() => signInWithGoogle('/workspace')}
                style={{ borderRadius: 8 }}
              >
                Continue with Google
              </Menu.Item>
              <Menu.Item
                leftSection={<IconBrandGithub size={16} />}
                onClick={() => signInWithGitHub('/workspace')}
                style={{ borderRadius: 8 }}
              >
                Continue with GitHub
              </Menu.Item>
              <Menu.Item
                leftSection={<IconBrandDiscord size={16} />}
                onClick={() => signInWithDiscord('/workspace')}
                style={{ borderRadius: 8 }}
              >
                Continue with Discord
              </Menu.Item>
              <Divider label="or" labelPosition="center" my={4} />
              <Menu.Item
                leftSection={<IconWallet size={16} />}
                onClick={openWalletLogin}
                style={{ borderRadius: 8 }}
              >
                Connect Wallet
              </Menu.Item>
            </Stack>
          </div>
        </Menu.Dropdown>
      </Menu>
    );
  }

  // ─── Authenticated state ───────────────────────────────────────────
  return (
    <Menu shadow="xl" width={280} position="bottom-end">
      <Menu.Target>
        <div
          role="button"
          tabIndex={0}
          aria-label={userName ? `Account menu for ${userName}${usage ? ` — ${usage.pct}% of credits used` : ''}` : 'Account menu'}
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            padding: 3,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            background: usage
              ? `conic-gradient(${usage.color} ${usage.pct * 3.6}deg, ${isDark ? '#2a2a2a' : '#e5e5e5'} 0deg)`
              : (isDark ? '#2a2a2a' : '#e5e5e5'),
          }}
        >
          <ActionIcon
            component="div"
            size={30}
            radius="xl"
            variant="filled"
            style={{
              backgroundColor: isDark ? '#3b82f6' : '#2563eb',
            }}
          >
            <Text size="xs" fw={600} c="white" style={{ lineHeight: 1 }}>
              {(userName || 'U').charAt(0).toUpperCase()}
            </Text>
          </ActionIcon>
        </div>
      </Menu.Target>
      <Menu.Dropdown style={{
        backgroundColor: isDark ? '#141414' : '#fff',
        border: `1px solid ${isDark ? '#2a2a2a' : '#e5e5e5'}`,
        borderRadius: 12,
        padding: 0,
      }}>
        {/* User Identity Header */}
        <div style={{
          padding: '12px 16px',
          borderBottom: `1px solid ${isDark ? '#1e1e1e' : '#f0f0f0'}`,
        }}>
          <Text size="sm" fw={600} c={isDark ? '#fff' : '#000'} truncate>
            {userName || 'User'}
          </Text>
          {userEmail && (
            <Text size="xs" c="dimmed" truncate>{userEmail}</Text>
          )}
        </div>

        {/* Actions */}
        <div style={{ padding: '6px 8px' }}>
          <MenuLink href="/projects" icon={<IconFolder size={16} />} label="My projects" />
          <MenuLink href="/settings/profile" icon={<IconUser size={16} />} label="Profile" />
          <MenuLink href="/settings/development" icon={<IconSettings size={16} />} label="Account Settings" />
          <MenuLink href="/settings/api-keys" icon={<IconKey size={16} />} label="API Keys" />
          <MenuLink href="/pricing" icon={<IconCoin size={16} />} label="Pricing" />
        </div>

        <Divider color={isDark ? '#1e1e1e' : '#f0f0f0'} />

        <div style={{ padding: '6px 8px' }}>
          <MenuLink href="/docs" icon={<IconBook2 size={16} />} label="Documentation" />
          <MenuLink href={DISCORD_URL} icon={<IconMessageCircle size={16} />} label="Community Forum" external />
          <MenuLink href={contactMailto('Codebase Feedback')} icon={<IconMessageCircle size={16} />} label="Send Feedback" external />
        </div>

        <Divider color={isDark ? '#1e1e1e' : '#f0f0f0'} />

        {/* Usage this cycle */}
        <div style={{ padding: '10px 16px' }}>
          <Text size="xs" c="dimmed" fw={600} mb={8}>Usage this cycle</Text>
          {loadingCredits ? (
            <Loader size="xs" />
          ) : credits ? (
            <Stack gap={8}>
              <Group justify="space-between">
                <Text size="xs" c={isDark ? '#aaa' : '#666'}>Credits left</Text>
                <Text size="xs" fw={600} c={credits.creditsRemaining > 0 ? '#22c55e' : '#ef4444'}>
                  {credits.creditsRemaining.toLocaleString()}
                </Text>
              </Group>
              {usage ? (
                <>
                  <Progress aria-label="Plan credits used" value={usage.pct} color={usage.color} size="sm" radius="xl" />
                  <Group justify="space-between" align="baseline" wrap="nowrap">
                    <Text size="xs" fw={700} c={isDark ? '#eee' : '#222'} style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {usage.used.toLocaleString()}
                      <Text span size="xs" c="dimmed" fw={400}> / {credits.allowance.toLocaleString()}</Text>
                    </Text>
                    <Text size="10px" c="dimmed" ta="right">
                      {usage.pct}% used{usage.days != null ? ` · resets in ${usage.days}d` : ''}
                    </Text>
                  </Group>
                </>
              ) : null}
              {credits.creditsRemaining <= 0 && <Text size="xs" c="red">No credits left</Text>}
              <Group gap={6} grow>
                <Button
                  component={Link}
                  href={isPaidPlan ? '/settings/billing' : '/pricing'}
                  size="compact-xs"
                  variant="light"
                >
                  {isPaidPlan ? 'Manage plan' : 'Upgrade'}
                </Button>
                <Button component={Link} href="/settings/billing" size="compact-xs" variant="subtle" color="teal">Top up</Button>
              </Group>
              <Text size="10px" c="dimmed" style={{ textTransform: 'capitalize' }}>{credits.plan} plan</Text>
            </Stack>
          ) : (
            <Text size="xs" c="dimmed">Unavailable</Text>
          )}
        </div>

        <Divider color={isDark ? '#1e1e1e' : '#f0f0f0'} />

        {/* Preferences */}
        <div style={{ padding: '10px 16px' }}>
          <Text size="xs" c="dimmed" fw={600} mb={8}>Defaults</Text>

          <Group justify="space-between" mb={8}>
            <Text size="xs">Theme</Text>
            <SegmentedControl
              size="xs"
              value={themeValue}
              onChange={handleThemeChange}
              disabled={savingTheme || !accountSettings}
              data={[
                { value: 'light', label: <IconSun size={12} /> },
                { value: 'dark', label: <IconMoon size={12} /> },
                { value: 'system', label: <IconDeviceDesktop size={12} /> },
              ]}
              styles={{
                root: {
                  backgroundColor: isDark ? '#1a1a1a' : '#f0f0f0',
                  borderRadius: 6,
                },
              }}
            />
          </Group>
          <Group justify="space-between" mb={8}>
            <Text size="xs">Language</Text>
            <Text size="xs" fw={500}>{accountSettings?.preferences.language?.toUpperCase() || 'EN'}</Text>
          </Group>
          <Group justify="space-between" mb={8}>
            <Text size="xs">Chat Position</Text>
            <Text size="xs" fw={500} style={{ textTransform: 'capitalize' }}>
              {accountSettings?.preferences.chatPosition || 'left'}
            </Text>
          </Group>
          <Group justify="space-between" mb={8}>
            <Text size="xs">Default Model</Text>
            <Text size="xs" fw={500}>{accountSettings?.preferences.defaultModel || 'd4f'}</Text>
          </Group>
          <Button
            component={Link}
            href="/settings/development"
            variant="light"
            color="blue"
            size="xs"
            fullWidth
            leftSection={<IconBolt size={14} />}
          >
            Manage Development Defaults
          </Button>
        </div>

        <Divider color={isDark ? '#1e1e1e' : '#f0f0f0'} />

        {/* Sign Out */}
        <div style={{ padding: '6px 8px' }}>
          <Menu.Item
            color="red"
            leftSection={<IconLogout size={16} />}
            onClick={handleLogout}
            disabled={loggingOut}
            style={{ borderRadius: 6 }}
          >
            {loggingOut ? 'Signing out...' : 'Sign Out'}
          </Menu.Item>
        </div>
      </Menu.Dropdown>
    </Menu>
  );
}
