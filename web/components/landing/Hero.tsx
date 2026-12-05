'use client';

import { Container, Text, Box, Stack, useMantineColorScheme } from '@mantine/core';
import { IconRobot, IconTerminal2 } from '@tabler/icons-react';
import Image from 'next/image';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { GradientText, Aurora, Particles } from '@/components/effects';
import { CreateComposer, useCreateComposer } from '@/components/create/CreateComposer';

export function Hero() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const t = useTranslations('marketing.hero');
  const create = useCreateComposer();

  return (
    <Box
      className="marketing-hero"
      style={{
        position: 'relative',
        overflow: 'hidden',
        background: isDark ? '#000' : '#fff',
      }}
    >
      {/* Smooth bottom gradient fade to black — behind content */}
      {isDark && (
        <Box
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: '200px',
            background: 'linear-gradient(to bottom, transparent 0%, #000 100%)',
            zIndex: 0,
            pointerEvents: 'none',
          }}
        />
      )}
      {/* Aurora + Particles self-gate to capable devices (useRichEffects). */}
      <Aurora
        colorStops={isDark
          ? ['#3b82f6', '#06b6d4', '#8b5cf6']
          : ['rgba(59,130,246,0.3)', 'rgba(6,182,212,0.2)', 'rgba(139,92,246,0.2)']
        }
        brightness={isDark ? 0.15 : 0.08}
        blend={0.8}
        speed={0.6}
      />
      <Particles
        count={isDark ? 35 : 20}
        color={isDark ? 'rgba(59, 130, 246, 0.25)' : 'rgba(59, 130, 246, 0.12)'}
        speed={0.3}
        size={1.5}
      />

      {/* Subtle grid overlay */}
      <Box
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: isDark
            ? 'linear-gradient(rgba(255,255,255,0.015) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.015) 1px, transparent 1px)'
            : 'linear-gradient(rgba(0,0,0,0.015) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,0.015) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
          pointerEvents: 'none',
        }}
      />

      <Container size="md" style={{ position: 'relative', zIndex: 1 }}>
        <Stack align="center" gap={0}>
          {/* Headline */}
          <Box
            component="h1"
            mb="md"
            style={{
              marginTop: 0,
              textAlign: 'center',
            }}
          >
            {/* Heading, subtitle, composer and screenshot render fully visible
                in the server HTML: they are the page's reason to exist and its
                LCP, so none of them waits on JS to fade in. Motion stays on the
                decorative background only. */}
            <div
              style={{
                fontSize: 'clamp(2.8rem, 7vw, 4.5rem)',
                fontWeight: 800,
                lineHeight: 1.05,
                letterSpacing: 0,
                color: isDark ? '#fff' : '#000',
              }}
            >
              {t('headlinePrimary')}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <GradientText
                className="hero-gradient-headline"
                colors={['#3b82f6', '#06b6d4', '#8b5cf6', '#ec4899', '#3b82f6']}
                animate={false}
                style={{
                  fontSize: 'clamp(2.8rem, 7vw, 4.5rem)',
                  fontWeight: 800,
                  lineHeight: 1.05,
                  letterSpacing: 0,
                }}
              >
                {t('headlineAccent')}
              </GradientText>
            </div>
          </Box>

          {/* Subtitle */}
          <Text
            size="lg"
            ta="center"
            mb={40}
            maw={540}
            style={{ lineHeight: 1.7, color: isDark ? '#aaa' : '#555' }}
          >
            {t('subtitle')}
          </Text>

          {/* The real Create workflow is the primary landing-page action. */}
          {/* The reveal wrapper is the stacking context the composer's options
              menu overflows into, so it carries the z-index. */}
          <div className="marketing-create-reveal">
            <Box className="marketing-create-wrap">
              {/* The marketing hero stays a single call to action — a model
                  dropdown and a chip row belong on /create, not here. */}
              <CreateComposer
                controller={create}
                className="marketing-create-composer"
                testId="hero-create-composer"
                showModelPicker={false}
                showSuggestions={false}
              />
            </Box>
          </div>

          <div className="marketing-create-meta">
            <Text
              className="marketing-hero-disclaimer"
              size="sm"
              ta="center"
              style={{ color: isDark ? '#a3a3a3' : '#666' }}
            >
              {t('ctaDisclaimer')}
            </Text>
            <Link href="/downloads#cli" prefetch={false} className="marketing-cli-link">
              <IconTerminal2 size={16} aria-hidden="true" />
              {t('ctaSecondary')}
            </Link>
            {/* Agents are a first-class customer: the same builds, paid per
                run with x402, no account. The hero says so instead of
                leaving it to the footer. */}
            <Link href="/agents" prefetch={false} className="marketing-cli-link" data-testid="hero-agents-link">
              <IconRobot size={16} aria-hidden="true" />
              {t('ctaAgents')}
            </Link>
          </div>

          {/* Product screenshot / video placeholder */}
          <div className="marketing-hero-preview-reveal">
            <Box
              maw={920}
              w="100%"
              style={{
                borderRadius: 20,
                border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
                overflow: 'hidden',
                boxShadow: isDark
                  ? '0 32px 100px rgba(0,0,0,0.7), 0 0 60px rgba(59,130,246,0.1), inset 0 1px 0 rgba(255,255,255,0.05)'
                  : '0 32px 100px rgba(0,0,0,0.1), 0 0 60px rgba(59,130,246,0.05)',
                background: isDark
                  ? 'linear-gradient(180deg, rgba(255,255,255,0.02) 0%, transparent 100%)'
                  : 'linear-gradient(180deg, rgba(0,0,0,0.01) 0%, transparent 100%)',
              }}
            >
              {/* Browser chrome */}
              <Box
                style={{
                  backgroundColor: isDark ? '#0c0c0c' : '#eef0f4',
                  borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)'}`,
                  padding: '10px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 6 }}>
                  <div style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: isDark ? '#333' : '#ddd' }} />
                  <div style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: isDark ? '#333' : '#ddd' }} />
                  <div style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: isDark ? '#333' : '#ddd' }} />
                </div>
                <Box
                  style={{
                    flex: 1,
                    height: 26,
                    borderRadius: 6,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text size="10px" c="dimmed">codebase.design</Text>
                </Box>
              </Box>

              <Box
                style={{
                  backgroundColor: isDark ? '#0a0a0a' : '#eef0f4',
                  overflow: 'hidden',
                }}
              >
                <Image
                  src="/hero-dashboard.webp"
                  alt={t('screenshotAlt')}
                  width={1323}
                  height={744}
                  priority
                  sizes="(max-width: 920px) 100vw, 920px"
                  style={{
                    width: '100%',
                    height: 'auto',
                    display: 'block',
                  }}
                />
              </Box>
            </Box>
          </div>
        </Stack>
      </Container>
    </Box>
  );
}
