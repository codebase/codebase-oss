'use client';

import { Box, Text, useMantineColorScheme } from '@mantine/core';
import type { CSSProperties, ReactNode } from 'react';
import { pricingTokens } from './tokens';
import { useHoverLift } from './useHoverLift';

type Variant = 'default' | 'highlighted' | 'danger';
type Density = 'comfortable' | 'compact';

export function PricingCard({
  children,
  variant = 'default',
  density = 'comfortable',
  badge,
  style,
  className,
  hoverable = true,
}: {
  children: ReactNode;
  variant?: Variant;
  density?: Density;
  badge?: string;
  style?: CSSProperties;
  className?: string;
  hoverable?: boolean;
}) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);
  const compact = density === 'compact';
  const { onMouseEnter, onMouseLeave, restBorder } = useHoverLift(isDark, variant, !hoverable || compact);

  const bg =
    variant === 'highlighted'
      ? tokens.cardBgHighlighted
      : tokens.cardBg;

  const glow =
    variant === 'highlighted'
      ? tokens.accentGlow
      : variant === 'danger'
        ? tokens.accentGlowDanger
        : 'none';

  return (
    <Box
      p={compact ? 'md' : 'xl'}
      className={className}
      style={{
        backgroundColor: bg,
        border: `1px solid ${restBorder}`,
        borderRadius: compact ? tokens.radiusDense : tokens.radiusCard,
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backdropFilter: tokens.blur,
        WebkitBackdropFilter: tokens.blur,
        transition: tokens.transition,
        boxShadow: glow,
        ...style,
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {badge ? (
        <Text
          size="10px"
          fw={700}
          tt="uppercase"
          style={{
            position: 'absolute',
            top: -10,
            right: 16,
            backgroundColor: variant === 'danger' ? '#ef4444' : tokens.accent,
            color: '#fff',
            padding: '2px 8px',
            borderRadius: 4,
            letterSpacing: '0.05em',
          }}
        >
          {badge}
        </Text>
      ) : null}
      {children}
    </Box>
  );
}
