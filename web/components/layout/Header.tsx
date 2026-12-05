'use client';

import {
  ActionIcon,
  Group,
  Burger,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconDiscount2 } from '@tabler/icons-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { UserMenu } from './UserMenu';
import { MobileNavDrawer } from './MobileNavDrawer';

interface HeaderProps {
  currentProjectId?: string | null;
  currentProjectName?: string;
  currentProjectUuid?: string;
}

export function Header({
  currentProjectId = null,
  currentProjectName,
  currentProjectUuid,
}: HeaderProps = {}) {
  const { colorScheme } = useMantineColorScheme();
  const [drawerOpened, { toggle: toggleDrawer, close: closeDrawer }] = useDisclosure(false);
  const isDark = colorScheme === 'dark';
  const pathname = usePathname();
  const { status } = useSession();
  const isAuthenticated = status === 'authenticated';

  // Close the mobile drawer whenever the route changes so the destination page
  // is visible instead of remaining covered by the sidebar overlay.
  useEffect(() => {
    closeDrawer();
  }, [pathname, closeDrawer]);

  return (
    <>
      <header
        style={{
          height: 42,
          backgroundColor: isDark ? 'transparent' : '#e8ecf1',
          borderBottom: isDark ? 'none' : '1px solid #d0d5dd',
          flexShrink: 0,
        }}
      >
        <Group h="100%" px="md" justify="space-between">
          {/* Left side — mobile Burger + Logo */}
          <Group gap={10} wrap="nowrap">
            <Burger
              opened={drawerOpened}
              onClick={toggleDrawer}
              hiddenFrom="sm"
              size="xs"
              color={isDark ? '#888' : '#666'}
              aria-label="Open navigation menu"
            />
            <Link
              href="/"
              aria-label="Codebase home"
              style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 0 }}
            >
              <svg width="18" height="18" viewBox="7 6 6 7" shapeRendering="crispEdges" style={{ flexShrink: 0, marginRight: -3 }}>
                <rect width="1" height="1" x="9" y="7" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="10" y="7" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="11" y="7" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="8" y="8" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="8" y="9" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="8" y="10" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="9" y="11" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="10" y="11" fill={isDark ? '#fff' : '#000'} />
                <rect width="1" height="1" x="11" y="11" fill={isDark ? '#fff' : '#000'} />
              </svg>
              <span style={{
                fontFamily: 'var(--font-silkscreen), cursive',
                fontSize: 14,
                fontWeight: 400,
                color: isDark ? '#fff' : '#000',
                lineHeight: 1,
                letterSpacing: 0,
              }}>
                odebase
              </span>
            </Link>
          </Group>

          {/* Right side — Upgrade + Promo + UserMenu */}
          <Group gap={8}>
            {isAuthenticated && (
              <Link
                href="/pricing"
                style={{
                  textDecoration: 'none',
                  fontSize: 12,
                  fontWeight: 500,
                  color: isDark ? '#60a5fa' : '#2563eb',
                  padding: '4px 10px',
                  borderRadius: 6,
                  border: `1px solid ${isDark ? 'rgba(59,130,246,0.3)' : 'rgba(37,99,235,0.2)'}`,
                  transition: 'all 0.15s ease',
                }}
              >
                Upgrade
              </Link>
            )}

            <Tooltip label="Pricing" position="bottom" withArrow openDelay={250}>
              <ActionIcon
                component={Link}
                href="/pricing"
                size={32}
                radius="xl"
                variant="default"
                aria-label="View pricing"
                style={{
                  background: isDark
                    ? 'radial-gradient(circle at 30% 22%, rgba(255,255,255,0.14), transparent 55%), linear-gradient(135deg, rgba(96,165,250,0.22) 0%, rgba(147,51,234,0.16) 100%)'
                    : 'radial-gradient(circle at 30% 22%, rgba(255,255,255,0.85), transparent 55%), linear-gradient(135deg, rgba(96,165,250,0.18) 0%, rgba(147,51,234,0.14) 100%)',
                  border: `1px solid ${isDark ? 'rgba(147,51,234,0.45)' : 'rgba(37,99,235,0.35)'}`,
                  boxShadow: isDark
                    ? 'inset 0 1px 0 rgba(255,255,255,0.08), 0 1px 2px rgba(0,0,0,0.4)'
                    : 'inset 0 1px 0 rgba(255,255,255,0.6), 0 1px 2px rgba(37,99,235,0.12)',
                  color: isDark ? '#c7b8ff' : '#4338ca',
                  transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                }}
              >
                <IconDiscount2 size={18} stroke={1.75} />
              </ActionIcon>
            </Tooltip>

            <UserMenu />
          </Group>
        </Group>
      </header>

      <MobileNavDrawer
        opened={drawerOpened}
        onClose={closeDrawer}
        currentProjectId={currentProjectId}
        currentProjectName={currentProjectName}
        currentProjectUuid={currentProjectUuid}
      />
    </>
  );
}
