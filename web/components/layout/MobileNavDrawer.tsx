'use client';

import {
  Group,
  Text,
  Drawer,
  Stack,
  Button,
  ActionIcon,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconBrandGoogle,
  IconBrandGithub,
  IconBrandDiscord,
  IconWallet,
  IconDeviceDesktop,
  IconSun,
  IconMoon,
  IconSettings,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { signInWithGoogle, signInWithGitHub, signInWithDiscord, logout } from '@/lib/auth-client';
import { useBreakpoint } from '@/lib/hooks';
import { WorkspaceSidebar } from '@/app/(app)/workspace/components/WorkspaceSidebar';

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '0.0.0';

interface MobileNavDrawerProps {
  opened: boolean;
  onClose: () => void;
  currentProjectId?: string | null;
  currentProjectName?: string;
  currentProjectUuid?: string;
  signInRedirect?: string;
}

export function MobileNavDrawer({
  opened,
  onClose,
  currentProjectId = null,
  currentProjectName,
  currentProjectUuid,
  signInRedirect = '/workspace',
}: MobileNavDrawerProps) {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const { status } = useSession();
  const isAuthenticated = status === 'authenticated';
  const checkingAuth = status === 'loading';
  const [loggingOut, setLoggingOut] = useState(false);

  const { rawIsMobile, rawIsTablet, viewOverride, setViewOverride } = useBreakpoint();
  const showOverrideToggle = rawIsMobile || rawIsTablet;

  const handleLogout = async () => {
    setLoggingOut(true);
    logout();
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      size={300}
      padding={0}
      withCloseButton
      closeButtonProps={{ c: '#888' }}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 0, paddingLeft: 12 }}>
          <svg width="18" height="18" viewBox="7 6 6 7" shapeRendering="crispEdges" style={{ flexShrink: 0, marginRight: -3 }}>
            <rect width="1" height="1" x="9" y="7" fill="#fff" />
            <rect width="1" height="1" x="10" y="7" fill="#fff" />
            <rect width="1" height="1" x="11" y="7" fill="#fff" />
            <rect width="1" height="1" x="8" y="8" fill="#fff" />
            <rect width="1" height="1" x="8" y="9" fill="#fff" />
            <rect width="1" height="1" x="8" y="10" fill="#fff" />
            <rect width="1" height="1" x="9" y="11" fill="#fff" />
            <rect width="1" height="1" x="10" y="11" fill="#fff" />
            <rect width="1" height="1" x="11" y="11" fill="#fff" />
          </svg>
          <span style={{
            fontFamily: 'var(--font-silkscreen), cursive',
            fontSize: 14,
            fontWeight: 400,
            color: '#fff',
            lineHeight: 1,
            letterSpacing: -0.5,
          }}>
            odebase
          </span>
        </div>
      }
      zIndex={1000000}
      styles={{
        content: {
          backgroundColor: '#000',
          backgroundImage: 'radial-gradient(ellipse 80% 60% at 50% 30%, rgba(59,130,246,0.05) 0%, transparent 70%)',
        },
        header: {
          backgroundColor: 'rgba(0,0,0,0.92)',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          paddingLeft: 16,
          paddingRight: 12,
          minHeight: 42,
        },
        body: {
          padding: 0,
          height: 'calc(100% - 42px)',
          display: 'flex',
          flexDirection: 'column',
        },
      }}
    >
      <style>{`
        .codebase-mobile-drawer-sidebar {
          width: 100% !important;
          min-width: 0 !important;
          height: auto !important;
          flex: 1 1 auto !important;
          background-color: transparent !important;
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
          border-right: 0 !important;
        }
        .codebase-mobile-drawer-sidebar button[aria-label*="ollapse"],
        .codebase-mobile-drawer-sidebar button[aria-label*="xpand"] {
          display: none !important;
        }
        .codebase-mobile-drawer-sidebar > div:nth-last-of-type(1),
        .codebase-mobile-drawer-sidebar > div:nth-last-of-type(2) {
          display: none !important;
        }
      `}</style>

      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <WorkspaceSidebar
          collapsed={false}
          onToggle={onClose}
          currentProjectId={currentProjectId}
          currentProjectName={currentProjectName}
          currentProjectUuid={currentProjectUuid}
          className="codebase-mobile-drawer-sidebar"
        />
      </div>

      {!checkingAuth && (
        <Group
          justify="space-between"
          align="center"
          wrap="nowrap"
          gap={8}
          p={12}
          style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}
        >
          {!isAuthenticated ? (
            <Group gap={8} align="center" wrap="nowrap">
              <Tooltip label="Continue with Google" withArrow>
                <ActionIcon
                  variant="default"
                  size="lg"
                  radius="md"
                  aria-label="Continue with Google"
                  onClick={() => { onClose(); signInWithGoogle(signInRedirect); }}
                >
                  <IconBrandGoogle size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Continue with GitHub" withArrow>
                <ActionIcon
                  variant="default"
                  size="lg"
                  radius="md"
                  aria-label="Continue with GitHub"
                  onClick={() => { onClose(); signInWithGitHub(signInRedirect); }}
                >
                  <IconBrandGithub size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Continue with Discord" withArrow>
                <ActionIcon
                  variant="default"
                  size="lg"
                  radius="md"
                  aria-label="Continue with Discord"
                  onClick={() => { onClose(); signInWithDiscord(signInRedirect); }}
                >
                  <IconBrandDiscord size={18} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Connect Wallet" withArrow>
                <ActionIcon
                  variant="default"
                  size="lg"
                  radius="md"
                  aria-label="Connect Wallet"
                  onClick={() => { onClose(); router.push(`/sign-in?redirect=${encodeURIComponent(signInRedirect)}`); }}
                >
                  <IconWallet size={18} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ) : (
            <span />
          )}

          <Group gap={8} align="center" wrap="nowrap">
            {showOverrideToggle && (
              <Tooltip
                label={viewOverride === 'desktop' ? 'Desktop view on — tap to reset' : 'Force desktop view'}
                withArrow
              >
                <ActionIcon
                  variant={viewOverride === 'desktop' ? 'filled' : 'default'}
                  color={viewOverride === 'desktop' ? 'blue' : undefined}
                  size="lg"
                  radius="md"
                  onClick={() =>
                    setViewOverride(viewOverride === 'desktop' ? null : 'desktop')
                  }
                  aria-label="Toggle desktop view"
                  aria-pressed={viewOverride === 'desktop'}
                >
                  <IconDeviceDesktop size={18} />
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={isDark ? 'Switch to light' : 'Switch to dark'} withArrow>
              <ActionIcon
                variant="default"
                size="lg"
                radius="md"
                onClick={() => setColorScheme(isDark ? 'light' : 'dark')}
                aria-label="Toggle color scheme"
                aria-pressed={isDark}
              >
                {isDark ? <IconSun size={18} /> : <IconMoon size={18} />}
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      )}

      {!checkingAuth && isAuthenticated && (
        <Stack gap={0} p={12} style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <Button
            variant="light"
            color="red"
            size="sm"
            fullWidth
            onClick={() => { onClose(); handleLogout(); }}
            loading={loggingOut}
            disabled={loggingOut}
          >
            Logout
          </Button>
        </Stack>
      )}

      <div style={{ padding: '8px 12px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <Button
          component={Link}
          href="/settings"
          onClick={onClose}
          variant="default"
          size="sm"
          fullWidth
          leftSection={<IconSettings size={16} />}
          styles={{ inner: { justifyContent: 'center' } }}
        >
          Settings
        </Button>
      </div>

      <div
        style={{
          padding: '10px 14px',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            backgroundColor: '#22c55e',
            flexShrink: 0,
          }}
        />
        <Text size="xs" c="dimmed">Connected</Text>
        <Text size="xs" c="dimmed" ff="monospace" style={{ marginLeft: 'auto' }}>
          v{APP_VERSION}
        </Text>
      </div>
    </Drawer>
  );
}
