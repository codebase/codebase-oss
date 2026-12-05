'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Box, useMantineColorScheme } from '@mantine/core';
import { pricingTokens } from '../tokens';

interface GlassCardProps {
  children: ReactNode;
  style?: CSSProperties;
  compact?: boolean;
}

export function GlassCard({ children, style, compact }: GlassCardProps) {
  const { colorScheme } = useMantineColorScheme();
  const tokens = pricingTokens(colorScheme === 'dark');
  return (
    <Box
      p={compact ? 'md' : 'lg'}
      style={{
        backgroundColor: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: compact ? tokens.radiusDense : tokens.radiusCard,
        backdropFilter: tokens.blur,
        WebkitBackdropFilter: tokens.blur,
        transition: tokens.transition,
        ...style,
      }}
    >
      {children}
    </Box>
  );
}
