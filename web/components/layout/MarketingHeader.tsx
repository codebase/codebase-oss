'use client';

import {
  ActionIcon,
  Burger,
  Divider,
  Drawer,
  Group,
  Stack,
  Text,
  Tooltip,
  useComputedColorScheme,
} from '@mantine/core';
import { spotlight } from '@mantine/spotlight';
import { IconSearch } from '@tabler/icons-react';
import { useDisclosure } from '@mantine/hooks';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { CONTACT_EMAIL, DOCS_URL } from '@/lib/publicUrls';
import { UserMenu } from './UserMenu';

export function MarketingHeader() {
  const colorScheme = useComputedColorScheme('dark');
  const isDark = colorScheme === 'dark';
  const [opened, { open, close }] = useDisclosure(false);
  const pathname = usePathname();
  // A signed-in visitor has work to return to; /workspace would open a new
  // blank project instead of their list.
  const { status: sessionStatus } = useSession();
  const openAppHref = sessionStatus === 'authenticated' ? '/projects' : '/workspace';
  const t = useTranslations('marketing.nav');
  const rootT = useTranslations();

  // Nav sections live inside the component so labels pick up the
  // active locale. Hrefs stay as paths — only labels translate.
  const navSections: { heading: string; links: { label: string; href: string; external?: boolean }[] }[] = [
    {
      heading: t('headings.product'),
      links: [
        { label: rootT('chat.rightPanel.info.workspace'), href: '/workspace' },
        { label: t('product.pricing'), href: '/pricing' },
        { label: t('product.baseBuilder'), href: '/base-builder' },
        { label: t('product.agents'), href: '/agents' },
        { label: t('product.proof'), href: '/proof' },
        { label: t('product.models'), href: '/models' },
        { label: t('product.downloads'), href: '/downloads' },
        { label: t('product.referrals'), href: '/referrals' },
        { label: rootT('workspace.filesPanel.documentation'), href: DOCS_URL },
      ],
    },
    {
      heading: t('headings.community'),
      links: [
        { label: t('community.gallery'), href: '/gallery' },
        { label: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}`, external: true },
      ],
    },
    {
      heading: t('headings.legal'),
      links: [
        { label: t('legal.terms'), href: '/terms' },
        { label: t('legal.privacy'), href: '/privacy' },
        { label: t('legal.dpa'), href: '/dpa' },
      ],
    },
  ];

  const linkColor = isDark ? '#d4d4d8' : '#1a1a1a';
  const activeColor = isDark ? '#fff' : '#000';
  const headingColor = isDark ? '#a1a1aa' : '#52525b';
  const dividerColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  // `external` is optional and unset today (every desktop link is internal),
  // but the render path below branches on it for off-site destinations.
  const desktopLinks: { label: string; href: string; external?: boolean }[] = [
    { label: t('product.pricing'), href: '/pricing' },
    { label: t('product.agents'), href: '/agents' },
    { label: t('product.proof'), href: '/proof' },
    { label: t('product.models'), href: '/models' },
    { label: t('community.gallery'), href: '/gallery' },
    { label: t('product.downloads'), href: '/downloads' },
    { label: rootT('workspace.filesPanel.documentation'), href: DOCS_URL },
  ];

  return (
    <header
      className="marketing-header"
      style={{
        minHeight: 42,
        backgroundColor: isDark ? 'transparent' : '#e8ecf1',
        borderBottom: isDark ? 'none' : '1px solid #d0d5dd',
        flexShrink: 0,
      }}
    >
      <Group h={42} px="md" justify="space-between" wrap="nowrap">
        <Group gap={6} wrap="nowrap">
          <Burger
            opened={opened}
            onClick={open}
            size="md"
            color={isDark ? '#fff' : '#000'}
            aria-label={t('openMenu')}
            hiddenFrom="sm"
          />
          <Link
            href="/"
            aria-label={t('homeAria')}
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
            <span
              style={{
                fontFamily: 'var(--font-silkscreen), cursive',
                fontSize: 14,
                fontWeight: 400,
                color: isDark ? '#fff' : '#000',
                lineHeight: 1,
                letterSpacing: -0.5,
              }}
            >
              odebase
            </span>
          </Link>
        </Group>

        <Group
          component="nav"
          aria-label="Primary"
          gap={18}
          wrap="nowrap"
          visibleFrom="sm"
          style={{ flex: 1, justifyContent: 'center' }}
        >
          {desktopLinks.map((link) => {
            const active = !link.external && pathname === link.href;
            const style: React.CSSProperties = {
              textDecoration: 'none',
              color: active ? activeColor : linkColor,
              fontSize: 13,
              fontWeight: active ? 600 : 500,
              transition: 'color 0.15s ease',
            };

            if (link.external) {
              return (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={style}
                >
                  {link.label}
                </a>
              );
            }

            return (
              <Link key={link.href} href={link.href} style={style}>
                {link.label}
              </Link>
            );
          })}
        </Group>

        <Group gap={8} wrap="nowrap">
          <Tooltip label="Search" withArrow>
            <ActionIcon
              variant="subtle"
              size="sm"
              radius={6}
              aria-label="Search pages and actions"
              onClick={() => spotlight.open()}
              style={{ color: isDark ? '#d4d4d8' : '#52525b' }}
            >
              <IconSearch size={16} />
            </ActionIcon>
          </Tooltip>
          <Link
            href={openAppHref}
            style={{
              textDecoration: 'none',
              fontSize: 12,
              fontWeight: 500,
              color: isDark ? '#d4d4d8' : '#52525b',
              transition: 'color 0.15s ease',
            }}
          >
            {t('openApp')}
          </Link>
          <UserMenu />
        </Group>
      </Group>

      <Drawer
        opened={opened}
        onClose={close}
        position="left"
        size={280}
        padding="lg"
        withCloseButton
        title={
          <Group gap={6} align="center">
            <svg width="16" height="16" viewBox="7 6 6 7" shapeRendering="crispEdges" style={{ flexShrink: 0, marginRight: -3 }}>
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
            <Text
              style={{
                fontFamily: 'var(--font-silkscreen), cursive',
                fontSize: 14,
                fontWeight: 400,
                color: isDark ? '#fff' : '#000',
                lineHeight: 1,
                letterSpacing: -0.5,
              }}
            >
              odebase
            </Text>
          </Group>
        }
        styles={{
          header: {
            paddingTop: 'max(var(--mantine-spacing-md), env(safe-area-inset-top))',
          },
          body: {
            paddingBottom: 'max(var(--mantine-spacing-md), env(safe-area-inset-bottom))',
          },
        }}
      >
        <Stack component="nav" aria-label="Site menu" gap="lg">
          {navSections.map((section) => (
            <Stack key={section.heading} gap={6}>
              <Text
                size="xs"
                fw={700}
                style={{
                  color: headingColor,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                }}
              >
                {section.heading}
              </Text>
              {section.links.map((link) => {
                const active = !link.external && pathname === link.href;
                const style: React.CSSProperties = {
                  textDecoration: 'none',
                  color: active ? activeColor : linkColor,
                  fontSize: 15,
                  fontWeight: active ? 600 : 400,
                  padding: '6px 0',
                  lineHeight: 1.4,
                };

                if (link.external) {
                  return (
                    <a
                      key={link.href}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={close}
                      style={style}
                    >
                      {link.label}
                    </a>
                  );
                }

                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={close}
                    style={style}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </Stack>
          ))}
          <Divider color={dividerColor} />
        </Stack>
      </Drawer>
    </header>
  );
}
