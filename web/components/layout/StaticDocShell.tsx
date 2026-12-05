'use client';

import { Box, Container, Paper, Stack, Text, Title, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';

interface StaticDocShellProps {
  /** Small uppercase label above the title (e.g. "Legal", "Trust & safety"). */
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Rendered between the header and the body card (e.g. a notice). */
  beforeBody?: ReactNode;
  children: ReactNode;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  accent?: string;
}

/**
 * Shared shell for the static marketing/legal pages (terms, privacy, dpa,
 * security, …). Wraps prose in a styled header + bordered surface so these
 * pages match the rest of the marketing site instead of dumping raw text on the background.
 */
export function StaticDocShell({
  eyebrow,
  title,
  subtitle,
  beforeBody,
  children,
  size = 'md',
  accent = '#3b82f6',
}: StaticDocShellProps) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';

  return (
    <Container size={size} py={56}>
      <Stack gap={24}>
        <Box>
          {eyebrow && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <span style={{ width: 22, height: 2, borderRadius: 2, background: accent, display: 'inline-block' }} />
              <Text fw={800} tt="uppercase" style={{ letterSpacing: '0.12em', fontSize: 12, color: accent }}>
                {eyebrow}
              </Text>
            </div>
          )}
          <Title order={1} style={{ fontSize: 'clamp(30px, 4vw, 44px)', lineHeight: 1.1 }}>
            {title}
          </Title>
          {subtitle && (
            <Text size="lg" c="dimmed" mt="md" style={{ lineHeight: 1.6, maxWidth: 680 }}>
              {subtitle}
            </Text>
          )}
        </Box>

        {beforeBody}

        <Paper
          p={{ base: 'lg', sm: 'xl' }}
          radius="lg"
          withBorder
          style={{
            position: 'relative',
            overflow: 'hidden',
            borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.10)',
            background: isDark
              ? 'linear-gradient(160deg, rgba(20,23,34,0.62) 0%, rgba(11,13,20,0.66) 100%)'
              : 'linear-gradient(160deg, #ffffff 0%, #f6f8fc 100%)',
            boxShadow: isDark ? '0 24px 70px rgba(2,6,23,0.4)' : '0 24px 70px rgba(15,23,42,0.08)',
          }}
        >
          <div
            aria-hidden
            style={{
              position: 'absolute', top: 0, left: 0, right: 0, height: 2,
              background: `linear-gradient(90deg, transparent, ${accent}, transparent)`, opacity: 0.7,
            }}
          />
          {children}
        </Paper>
      </Stack>
    </Container>
  );
}
