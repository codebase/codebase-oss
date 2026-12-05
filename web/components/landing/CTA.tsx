'use client';

import { Container, Text, Title, Button, Box, Group, Stack, useMantineColorScheme } from '@mantine/core';
import { IconArrowRight } from '@tabler/icons-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AnimatedContent, GradientText, Aurora } from '@/components/effects';

export function CTA() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const t = useTranslations('marketing.cta');

  return (
    <Box
      py={120}
      style={{
        position: 'relative',
        overflow: 'hidden',
        backgroundColor: isDark ? '#000' : '#fff',
        borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}`,
      }}
    >
      {/* Subtle aurora in background */}
      <Aurora
        colorStops={isDark
          ? ['#3b82f6', '#8b5cf6']
          : ['rgba(59,130,246,0.2)', 'rgba(139,92,246,0.15)']
        }
        brightness={isDark ? 0.08 : 0.04}
        blend={1}
        speed={0.4}
      />

      <Container size="xs" style={{ position: 'relative', zIndex: 1, textAlign: 'center' }}>
        <AnimatedContent direction="up" distance={25} blur>
          <Stack align="center" gap="lg">
            <Title
              order={2}
              style={{
                fontSize: 'clamp(1.8rem, 4vw, 2.6rem)',
                fontWeight: 800,
                letterSpacing: 0,
                lineHeight: 1.15,
              }}
            >
              <GradientText
                colors={['#3b82f6', '#06b6d4', '#8b5cf6', '#3b82f6']}
                animationSpeed={4}
              >
                {t('headline')}
              </GradientText>
            </Title>

            <Text size="md" style={{ color: isDark ? '#9a9a9a' : '#777', maxWidth: 420, lineHeight: 1.7 }}>
              {t('subtitle')}
            </Text>

            <Group justify="center" gap="sm" mt="sm">
              <Button
                component={Link}
                href="/workspace"
                className="hero-primary-cta"
                size="lg"
                radius="xl"
                rightSection={<IconArrowRight size={18} />}
                styles={{
                  root: {
                    fontWeight: 600,
                    border: 'none',
                    paddingLeft: 32,
                    paddingRight: 28,
                    height: 52,
                    boxShadow: '0 0 30px rgba(59, 130, 246, 0.4), 0 4px 12px rgba(59, 130, 246, 0.2)',
                    transition: 'all 0.3s cubic-bezier(0.25, 0.1, 0.25, 1)',
                  },
                }}
              >
                {t('ctaPrimary')}
              </Button>
              <Button
                component={Link}
                href="/pricing"
                size="lg"
                variant="subtle"
                radius="xl"
                styles={{
                  root: {
                    color: isDark ? '#888' : '#777',
                    fontWeight: 500,
                    height: 52,
                    transition: 'all 0.2s',
                  },
                }}
              >
                {t('ctaSecondary')}
              </Button>
            </Group>
          </Stack>
        </AnimatedContent>
      </Container>
    </Box>
  );
}
