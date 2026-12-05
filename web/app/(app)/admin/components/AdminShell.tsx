'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { isDevSettingsBypassEnabled } from '@/lib/devSettingsBypass';
import { api } from '@/convex/_generated/api';
import {
  Alert,
  Badge,
  Box,
  Burger,
  Button,
  Drawer,
  Group,
  Kbd,
  ScrollArea,
  Stack,
  Text,
  UnstyledButton,
  TextInput,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { spotlight } from '@mantine/spotlight';
import {
  IconHome,
  IconCurrencyDollar,
  IconUsers,
  IconShieldLock,
  IconAdjustmentsAlt,
  IconHistory,
  IconBoxSeam,
  IconCrown,
  IconFlask,
  IconSearch,
  IconUserShield,
  IconChartBar,
  IconFilter,
  IconHeartRateMonitor,
  IconHeartbeat,
  IconRocket,
  IconDatabase,
  IconScale,
  IconAffiliate,
  IconGavel,
  IconKey,
  IconTerminal2,
  IconReceipt,
  IconWorld,
  IconLock,
  IconRoute,
} from '@tabler/icons-react';
import { Header } from '@/components/layout/Header';
import { SearchSpotlight } from '@/components/layout/SearchSpotlight';

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
  disabled?: boolean;
};

/**
 * Pages that exist and compile but are hidden from the sidebar until there
 * are users to measure. A direct URL still works for the founder. Adding a
 * route back to nav is a one-line deletion here; nothing else changes.
 */
export const ADMIN_DEFERRED_ROUTES: ReadonlySet<string> = new Set([
  '/admin/build-success', // home + Sentry cover it until build volume justifies a dashboard
  '/admin/router', // model-router telemetry needs organic traffic to read
  '/admin/lifecycle', // LTV / ARPU / CAC are fiction before revenue
  '/admin/cohorts', // weekly retention needs weeks of users
  '/admin/referrals', // referral analytics; config stays reachable by URL
  '/admin/admins', // one founder, no roles to manage yet
  '/admin/access', // API keys, OAuth clients and share links have no holders yet
  '/admin/secrets', // per-project secret vault; nothing stored yet
  '/admin/trailbase', // backend inventory for a fleet of zero
  '/admin/abuse', // the sweep cron still runs and the user drawer still flags
]);

const NAV: Array<{ group: string; items: NavItem[] }> = [
  {
    group: 'Overview',
    items: [
      { href: '/admin', label: 'Home', icon: IconHome },
      { href: '/admin/sessions', label: 'Sessions', icon: IconTerminal2 },
      { href: '/admin/build-success', label: 'Build Success', icon: IconBoxSeam },
      { href: '/admin/router', label: 'Model Router', icon: IconRoute },
    ],
  },
  {
    group: 'Growth',
    items: [
      { href: '/admin/funnel', label: 'Conversion funnel', icon: IconFilter },
      { href: '/admin/lifecycle', label: 'LTV / ARPU / CAC', icon: IconHeartRateMonitor },
      { href: '/admin/cohorts', label: 'Cohorts', icon: IconChartBar },
      { href: '/admin/referrals', label: 'Referrals', icon: IconAffiliate },
    ],
  },
  {
    group: 'Finance',
    items: [
      { href: '/admin/billing', label: 'Billing ops', icon: IconReceipt },
      { href: '/admin/pricing', label: 'Pricing', icon: IconCurrencyDollar },
    ],
  },
  {
    group: 'Operations',
    items: [
      { href: '/admin/launch', label: 'Launch Config', icon: IconRocket },
      { href: '/admin/health', label: 'Provider Health', icon: IconHeartbeat },
      { href: '/admin/delivery', label: 'Delivery', icon: IconWorld },
      { href: '/admin/users', label: 'Users', icon: IconUsers },
      { href: '/admin/levers', label: 'Levers', icon: IconAdjustmentsAlt },
      { href: '/admin/admins', label: 'Admins', icon: IconUserShield },
      { href: '/admin/access', label: 'Access & keys', icon: IconKey },
      { href: '/admin/secrets', label: 'Secrets', icon: IconLock },
      { href: '/admin/trailbase', label: 'TrailBase', icon: IconDatabase },
      { href: '/admin/abuse', label: 'Abuse', icon: IconShieldLock },
    ],
  },
  {
    group: 'Trust & Safety',
    items: [
      { href: '/admin/moderation', label: 'Moderation', icon: IconGavel },
      { href: '/admin/privacy', label: 'Privacy requests', icon: IconScale },
    ],
  },
  {
    group: 'Audit',
    items: [{ href: '/admin/audit', label: 'Audit log', icon: IconHistory }],
  },
];

// What the sidebar actually renders: the week-one set. `NAV` keeps the
// deferred entries so the mobile header can still label a direct visit.
const VISIBLE_NAV = NAV.map((section) => ({
  ...section,
  items: section.items.filter((item) => !ADMIN_DEFERRED_ROUTES.has(item.href)),
})).filter((section) => section.items.length > 0);

function currentSectionLabel(pathname: string): string {
  for (const section of NAV) {
    for (const item of section.items) {
      if (pathname === item.href) return item.label;
    }
  }
  // Fallback: longest matching href under /admin.
  let best: { href: string; label: string } | null = null;
  for (const section of NAV) {
    for (const item of section.items) {
      if (pathname.startsWith(item.href) && (!best || item.href.length > best.href.length)) {
        best = { href: item.href, label: item.label };
      }
    }
  }
  return best?.label ?? 'Admin';
}

// Body of the nav — shared between the desktop sidebar and the mobile Drawer.
function NavBody({
  pathname,
  onItemClick,
  isMac,
}: {
  pathname: string;
  onItemClick?: () => void;
  isMac: boolean;
}) {
  return (
    <Stack gap="sm">
      <Group gap={6} px={8} mb={2} wrap="nowrap">
        <IconShieldLock size={14} color="#f59e0b" />
        <Text size="10px" fw={700} c="dimmed" style={{ letterSpacing: '0.08em' }}>
          ADMIN
        </Text>
      </Group>

      <UnstyledButton
        onClick={() => {
          spotlight.open();
          onItemClick?.();
        }}
        aria-label="Open search (⌘K)"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          height: 36,
          padding: '0 10px',
          borderRadius: 6,
          border: '1px solid rgba(255,255,255,0.07)',
          color: '#888',
          fontSize: 12,
          transition: 'border-color 0.15s ease',
        }}
      >
        <IconSearch size={13} />
        <span style={{ flex: 1, textAlign: 'left' }}>Search</span>
        <Kbd style={{ fontSize: 10, padding: '1px 5px' }}>{isMac ? '⌘K' : 'Ctrl K'}</Kbd>
      </UnstyledButton>

      <Stack gap="md" mt={4}>
        {VISIBLE_NAV.map((section) => (
          <Box key={section.group}>
            <Text
              size="10px"
              fw={700}
              c="dimmed"
              px={10}
              py={4}
              style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}
            >
              {section.group}
            </Text>
            <Stack gap={2}>
              {section.items.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                const baseStyle: React.CSSProperties = {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '9px 10px',
                  borderRadius: 6,
                  fontSize: 13,
                  minHeight: 40,
                  color: item.disabled
                    ? 'rgba(255,255,255,0.25)'
                    : active
                    ? '#60a5fa'
                    : 'rgba(255,255,255,0.7)',
                  background: active ? 'rgba(59,130,246,0.08)' : 'transparent',
                  textDecoration: 'none',
                  cursor: item.disabled ? 'not-allowed' : 'pointer',
                };
                if (item.disabled) {
                  return (
                    <div key={item.href} style={baseStyle} aria-disabled>
                      <Icon size={14} />
                      <span style={{ flex: 1 }}>{item.label}</span>
                      <Badge size="xs" variant="light" color="gray">
                        soon
                      </Badge>
                    </div>
                  );
                }
                return (
                  <Link key={item.href} href={item.href} style={baseStyle} onClick={onItemClick}>
                    <Icon size={14} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </Stack>
          </Box>
        ))}
      </Stack>
    </Stack>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const externalId = useAdminCallerId();
  const devBypass = isDevSettingsBypassEnabled();

  const [drawerOpened, { toggle: toggleDrawer, close: closeDrawer }] = useDisclosure(false);

  // Close the admin drawer whenever the route changes so the next page is
  // visible rather than still overlaid.
  useEffect(() => {
    closeDrawer();
  }, [pathname, closeDrawer]);

  const me = useQuery(
    api.admin.auth.me,
    externalId ? { externalId } : 'skip',
  ) as { role: string | null; email?: string } | undefined;

  // Bootstrap awareness — if no founder exists yet, any signed-in operator
  // who passed the passkey gate can self-promote via the claim button below.
  const founderState = useQuery(api.admin.auth.anyFounder, {}) as
    | { exists: boolean }
    | undefined;
  const bootstrapAvailable = founderState?.exists === false;

  const assignRole = useMutation(api.admin.auth.assignRole);
  const [bootstrapBusy, setBootstrapBusy] = useState(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  // Deploy-time FOUNDER_BOOTSTRAP_TOKEN, typed by the operator. Without it the
  // first signup on a fresh deployment owned the admin surface (launch T0.7).
  const [bootstrapToken, setBootstrapToken] = useState('');

  const claimFounder = async () => {
    if (!externalId) return;
    setBootstrapBusy(true);
    setBootstrapError(null);
    try {
      await assignRole({
        callerExternalId: externalId,
        targetExternalId: externalId,
        role: 'founder',
        bootstrapToken,
      });
      // No need to reload — Convex useQuery will surface the new role reactively.
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setBootstrapError(msg);
    } finally {
      setBootstrapBusy(false);
    }
  };

  // Wait for the role query before judging the account — otherwise the
  // "not an operator" alert flashes on every load while `me` is in flight.
  const roleLoaded = me !== undefined;
  const canOperate = !!me?.role && ['founder', 'admin', 'staff'].includes(me.role);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const sectionLabel = currentSectionLabel(pathname);

  return (
    <Box
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: '100vh',
        backgroundColor: '#07070a',
        color: 'rgba(255,255,255,0.9)',
      }}
    >
      {/* Topbar — site brand / UserMenu. Same component as the rest of the app. */}
      <Header />

      <Box style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* Desktop sidebar — hidden on mobile, shown at ≥ sm */}
        <Box
          visibleFrom="sm"
          style={{
            width: 220,
            flexShrink: 0,
            borderRight: '1px solid rgba(255,255,255,0.06)',
            padding: '14px 12px',
            background: 'rgba(255,255,255,0.02)',
          }}
        >
          <NavBody pathname={pathname} isMac={isMac} />
        </Box>

        {/* Main column — mobile admin bar on top, then content */}
        <Box style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {/* Mobile admin bar — only below sm. Burger opens the admin Drawer. */}
          <Box
            hiddenFrom="sm"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 12px',
              borderBottom: '1px solid rgba(255,255,255,0.06)',
              background: 'rgba(255,255,255,0.02)',
              minHeight: 44,
            }}
          >
            <Burger
              opened={drawerOpened}
              onClick={toggleDrawer}
              size="sm"
              color="#888"
              aria-label={drawerOpened ? 'Close admin menu' : 'Open admin menu'}
            />
            <IconShieldLock size={14} color="#f59e0b" />
            <Text size="xs" fw={600} style={{ letterSpacing: '0.04em' }}>
              Admin · {sectionLabel}
            </Text>
            <Box style={{ flex: 1 }} />
            <UnstyledButton
              onClick={() => spotlight.open()}
              aria-label="Open search"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 36,
                height: 36,
                borderRadius: 6,
                color: '#888',
              }}
            >
              <IconSearch size={16} />
            </UnstyledButton>
          </Box>

          {/* Page content */}
          <Box
            px={{ base: 'sm', sm: 'md', md: 'lg' }}
            py={{ base: 'sm', sm: 'md', md: 'lg' }}
            style={{ minWidth: 0, flex: 1 }}
          >
            {devBypass && canOperate && (
              <Alert color="yellow" variant="light" mb="md" icon={<IconFlask size={18} />}>
                <Text size="sm">
                  <strong>Dev bypass</strong> — acting as the synthetic operator{' '}
                  <code>{externalId}</code> because <code>NEXT_PUBLIC_DEV_SETTINGS_BYPASS=true</code>.
                  Local development only; this path does not exist in a production build.
                </Text>
              </Alert>
            )}
            {roleLoaded && !canOperate && externalId && bootstrapAvailable && (
              <Alert color="blue" variant="light" mb="md" title="Claim founder role — bootstrap" icon={<IconCrown size={18} />}>
                <Stack gap="xs">
                  <Text size="sm">
                    No founder exists yet. The account <code>{me?.email ?? externalId}</code> can
                    self-promote to <strong>founder</strong> now — this is the one-time bootstrap
                    path. It requires the deployment's founder bootstrap token, set by whoever
                    provisioned this environment.
                  </Text>
                  <TextInput
                    size="sm"
                    type="password"
                    label="Founder bootstrap token"
                    placeholder="FOUNDER_BOOTSTRAP_TOKEN from the deployment"
                    value={bootstrapToken}
                    onChange={(e) => setBootstrapToken(e.currentTarget.value)}
                    autoComplete="off"
                  />
                  {bootstrapError && (
                    <Text size="xs" c="red">{bootstrapError}</Text>
                  )}
                  <Group>
                    <Button
                      size="sm"
                      leftSection={<IconCrown size={16} />}
                      onClick={claimFounder}
                      loading={bootstrapBusy}
                      disabled={!bootstrapToken}
                    >
                      Claim founder role
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            )}
            {roleLoaded && !canOperate && externalId && !bootstrapAvailable && founderState !== undefined && (
              <Alert color="red" variant="light" mb="md" title="Not an operator account">
                <Text size="sm">
                  You passed the passkey gate, but the account <code>{me?.email ?? externalId}</code>{' '}
                  does not have an admin role. A founder already exists, so the bootstrap path is
                  closed — have them run <code>admin.auth.assignRole</code> with your externalId to
                  grant access, then reload.
                </Text>
              </Alert>
            )}
            {!externalId && (
              <Box
                mb="md"
                p="lg"
                style={{
                  background: 'linear-gradient(135deg, rgba(59,130,246,0.08) 0%, rgba(245,158,11,0.06) 100%)',
                  border: '1px solid rgba(59,130,246,0.25)',
                  borderRadius: 10,
                }}
              >
                <Group justify="space-between" align="center" wrap="wrap" gap="lg">
                  <Stack gap={4} style={{ flex: 1, minWidth: 260 }}>
                    <Group gap={8}>
                      <IconShieldLock size={16} color="#f59e0b" />
                      <Text size="xs" tt="uppercase" fw={700} c="dimmed" style={{ letterSpacing: '0.08em' }}>
                        Step 2 of 2 — Sign in
                      </Text>
                    </Group>
                    <Text size="lg" fw={700}>
                      Admin passkey verified. Sign in to unlock admin data.
                    </Text>
                    <Text size="sm" c="dimmed">
                      The passkey got you past the URL gate. Your user account with an admin role is the
                      second layer — it's what Convex mutations check. Sign in, then if no founder exists
                      yet you'll see a <strong>Claim founder role</strong> button here.
                    </Text>
                  </Stack>
                  <Group gap="xs">
                    <Button
                      component={Link}
                      href={`/sign-in?redirect=${encodeURIComponent(pathname)}`}
                      leftSection={<IconUserShield size={16} />}
                      size="md"
                    >
                      Sign in
                    </Button>
                  </Group>
                </Group>
              </Box>
            )}
            {children}
          </Box>
        </Box>
      </Box>

      {/* Mobile drawer — same NavBody content as the desktop sidebar */}
      <Drawer
        opened={drawerOpened}
        onClose={closeDrawer}
        position="left"
        size="min(280px, 85vw)"
        withCloseButton={false}
        hiddenFrom="sm"
        padding="md"
        styles={{
          content: { background: '#07070a', color: 'rgba(255,255,255,0.9)' },
          body: { padding: 0 },
        }}
      >
        <ScrollArea h="100%" type="auto" offsetScrollbars>
          <Box p="md">
            <NavBody pathname={pathname} onItemClick={closeDrawer} isMac={isMac} />
          </Box>
        </ScrollArea>
      </Drawer>

      {/* Command palette (⌘K) — registered once per shell */}
      <SearchSpotlight sidebarCollapsed={false} onToggleSidebar={() => {}} />
    </Box>
  );
}
