'use client';

import {
  ActionIcon,
  Box,
  Container,
  Divider,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Tooltip,
  useComputedColorScheme,
} from '@mantine/core';
import {
  IconBrandDiscord,
  IconBrandGithub,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CONTACT_EMAIL, DISCORD_URL, DOCS_URL, PUBLIC_SOURCE_URL } from '@/lib/publicUrls';

const GITHUB_URL = PUBLIC_SOURCE_URL;

type SocialLink = {
  label: string;
  href: string;
  icon: typeof IconBrandGithub;
  external: boolean;
};

// Brand names stay as proper nouns — not localized.
const socialLinks: SocialLink[] = [
  { label: 'GitHub', href: GITHUB_URL, icon: IconBrandGithub, external: true },
  { label: 'Discord', href: DISCORD_URL, icon: IconBrandDiscord, external: true },
];

export function Footer() {
  const colorScheme = useComputedColorScheme('dark');
  const isDark = colorScheme === 'dark';
  const year = new Date().getFullYear();
  const t = useTranslations('marketing.footer');
  const rootT = useTranslations();

  const productLinks = [
    { label: rootT('chat.rightPanel.info.workspace'), href: '/workspace' },
    { label: t('product.pricing'), href: '/pricing' },
    { label: t('product.gallery'), href: '/gallery' },
    { label: t('product.downloads'), href: '/downloads' },
    { label: rootT('workspace.filesPanel.documentation'), href: DOCS_URL },
    { label: t('product.referrals'), href: '/referrals' },
    { label: t('product.agents'), href: '/agents' },
  ];

  const legalLinks = [
    { label: t('legal.terms'), href: '/terms' },
    { label: t('legal.privacy'), href: '/privacy' },
    { label: t('legal.dpa'), href: '/dpa' },
    { label: t('legal.security'), href: '/security' },
    { label: t('legal.gdpr'), href: '/privacy#legal-bases-for-users-in-the-eea-uk-and-switzerland' },
    // The policy has no standalone "do not sell" heading; the statement lives
    // in the disclosure section, so link there rather than to a dead anchor.
    { label: t('legal.doNotSell'), href: '/privacy#when-we-disclose-information' },
  ];

  const communityLinks = [
    { label: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}`, external: true },
    { label: 'GitHub', href: GITHUB_URL, external: true },
    { label: 'Discord', href: DISCORD_URL, external: true },
  ];

  const linkColor = isDark ? '#a3a3a3' : '#555';
  const linkHover = isDark ? '#fff' : '#000';
  const headingColor = isDark ? '#e5e5e5' : '#1a1a1a';

  return (
    <Box
      component="footer"
      style={{
        borderTop: `1px solid ${isDark ? '#1f1f1f' : '#e5e7eb'}`,
        backgroundColor: isDark ? 'rgba(10,10,10,0.5)' : '#fafbfc',
        marginTop: 64,
      }}
    >
      <Container size="lg" py={48}>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing={32}>
          {/* Brand + socials */}
          <Stack gap={14}>
            <Group gap={6} align="center" role="img" aria-label="Codebase">
              <svg aria-hidden="true" width="18" height="18" viewBox="7 6 6 7" shapeRendering="crispEdges" style={{ flexShrink: 0, marginRight: -3 }}>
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
                aria-hidden="true"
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
            <Text size="xs" c="dimmed" style={{ maxWidth: 260, lineHeight: 1.55 }}>
              {t('tagline')}
            </Text>
            <Group gap={8} mt={4}>
              {socialLinks.map(({ label, href, icon: Icon, external }) => {
                const actionIconStyle = {
                  backgroundColor: 'transparent',
                  border: `1px solid ${isDark ? '#262626' : '#e5e7eb'}`,
                  color: linkColor,
                };
                const iconChild = <Icon size={16} stroke={1.75} />;
                return (
                  <Tooltip
                    key={label}
                    label={external ? label : t('tooltipComingSoon', { label })}
                    position="top"
                    withArrow
                    openDelay={250}
                  >
                    {external ? (
                      <ActionIcon
                        component="a"
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        variant="default"
                        size="lg"
                        radius="md"
                        aria-label={label}
                        style={actionIconStyle}
                      >
                        {iconChild}
                      </ActionIcon>
                    ) : (
                      <ActionIcon
                        component={Link}
                        href={href}
                        variant="default"
                        size="lg"
                        radius="md"
                        aria-label={label}
                        style={actionIconStyle}
                      >
                        {iconChild}
                      </ActionIcon>
                    )}
                  </Tooltip>
                );
              })}
            </Group>
          </Stack>

          {/* Product */}
          <Stack gap={10}>
            <Text size="xs" fw={700} style={{ color: headingColor, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {t('headings.product')}
            </Text>
            {productLinks.map(({ label, href }) => (
              <FooterLink key={href} href={href} color={linkColor} hoverColor={linkHover}>
                {label}
              </FooterLink>
            ))}
          </Stack>

          {/* Legal */}
          <Stack gap={10}>
            <Text size="xs" fw={700} style={{ color: headingColor, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {t('headings.legal')}
            </Text>
            {legalLinks.map(({ label, href }) => (
              <FooterLink key={href} href={href} color={linkColor} hoverColor={linkHover}>
                {label}
              </FooterLink>
            ))}
          </Stack>

          {/* Contact */}
          <Stack gap={10}>
            <Text size="xs" fw={700} style={{ color: headingColor, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {t('headings.community')}
            </Text>
            {communityLinks.map(({ label, href, external }) => (
              <FooterLink key={href} href={href} color={linkColor} hoverColor={linkHover} external={external}>
                {label}
              </FooterLink>
            ))}
          </Stack>
        </SimpleGrid>

        <Divider my={28} color={isDark ? '#1f1f1f' : '#e5e7eb'} />

        <Group justify="space-between" gap="sm" wrap="wrap">
          <Text size="xs" c="dimmed">
            {t('copyright', { year })}
          </Text>
          <Text size="xs" c="dimmed">
            Operated by QuantumDesk LTD
          </Text>
        </Group>
      </Container>
    </Box>
  );
}

function FooterLink({
  href,
  children,
  color,
  hoverColor,
  external = false,
}: {
  href: string;
  children: React.ReactNode;
  color: string;
  hoverColor: string;
  external?: boolean;
}) {
  const style: React.CSSProperties = {
    color,
    fontSize: 13,
    textDecoration: 'none',
    lineHeight: 1.5,
    transition: 'color 0.15s ease',
  };
  const onMouseEnter = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.currentTarget.style.color = hoverColor;
  };
  const onMouseLeave = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.currentTarget.style.color = color;
  };

  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        style={style}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        {children}
      </a>
    );
  }

  return (
    <Link href={href} style={style} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      {children}
    </Link>
  );
}
