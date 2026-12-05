'use client';

import Link from 'next/link';
import { useMantineColorScheme } from '@mantine/core';
import { Aurora } from '@/components/effects/Aurora';
import { AnimatedContent } from '@/components/effects/AnimatedContent';

export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';

  const auroraColors = isDark
    ? ['#3b82f6', '#06b6d4', '#8b5cf6']
    : ['rgba(59,130,246,0.3)', 'rgba(6,182,212,0.2)', 'rgba(139,92,246,0.2)'];

  return (
    <div
      style={{
        position: 'relative',
        minHeight: '100vh',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px',
        backgroundColor: isDark ? '#060010' : '#f4f6fb',
        color: isDark ? '#fff' : '#000',
        overflow: 'hidden',
      }}
    >
      <Aurora
        colorStops={auroraColors}
        brightness={isDark ? 0.18 : 0.12}
        blend={0.7}
        speed={0.4}
      />

      <div
        style={{
          position: 'relative',
          zIndex: 5,
          width: '100%',
          maxWidth: 440,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 20,
        }}
      >
        <AnimatedContent direction="up" distance={16} blur duration={0.6}>
          <Link
            href="/"
            style={{
              textDecoration: 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 0,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/favicon.svg"
              alt=""
              width={28}
              height={28}
              style={{ filter: isDark ? 'none' : 'invert(1)' }}
            />
            <span
              style={{
                fontSize: 22,
                fontWeight: 600,
                letterSpacing: '-0.02em',
                color: isDark ? 'rgba(255,255,255,0.99)' : 'rgba(0,0,0,0.9)',
                marginLeft: -4,
                marginTop: 5,
              }}
            >
              odebase
            </span>
          </Link>
        </AnimatedContent>

        <AnimatedContent direction="up" distance={20} blur duration={0.7} delay={0.1}>
          <div
            style={{
              width: 'min(440px, calc(100vw - 32px))',
              borderRadius: 20,
              padding: '28px 24px',
              background: isDark
                ? 'rgba(8, 4, 24, 0.55)'
                : 'rgba(240, 244, 255, 0.65)',
              backdropFilter: 'blur(32px) saturate(1.8)',
              WebkitBackdropFilter: 'blur(32px) saturate(1.8)',
              border: isDark
                ? '1px solid rgba(255,255,255,0.10)'
                : '1px solid rgba(0,0,0,0.07)',
              boxShadow: isDark
                ? '0 24px 64px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.08), inset 0 -1px 0 rgba(255,255,255,0.03)'
                : '0 24px 64px rgba(0,0,0,0.12), inset 0 1px 0 rgba(255,255,255,0.8)',
            }}
          >
            {children}
          </div>
        </AnimatedContent>
      </div>
    </div>
  );
}
