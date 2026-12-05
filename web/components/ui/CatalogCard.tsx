'use client';

import { Card } from '@mantine/core';
import type { CSSProperties, ReactNode } from 'react';

interface CatalogCardProps {
  children: ReactNode;
  /** Accent used for the top hairline and hover border. */
  accent?: string;
  /** Disable the hover lift (e.g. non-interactive info cards). */
  interactive?: boolean;
  /** Mantine Card padding token, or a raw px value (0 for edge-to-edge media). */
  padding?: string | number;
  onClick?: () => void;
  style?: CSSProperties;
}

/**
 * Shared surface for the catalog grids (skills, frameworks, gallery, benchmark).
 * Gives the previously flat Mantine cards real depth — a layered gradient
 * surface, a thin accent hairline, and a hover lift — so the pages read as one
 * polished family instead of dark rectangles.
 *
 * Scheme-dependent colors go through CSS `light-dark()` and custom properties
 * rather than a `useMantineColorScheme()` boolean. The JS hook resolves after
 * hydration, so a card that branched on it painted its dark surface under a
 * light color scheme — dark text on a dark gradient. `light-dark()` is what
 * lib/theme.ts already uses, and it tracks [data-mantine-color-scheme] in CSS
 * with no render pass involved.
 */
export function CatalogCard({ children, accent = '#3b82f6', interactive = true, padding = 'lg', onClick, style }: CatalogCardProps) {
  return (
    <Card
      padding={padding}
      radius={14}
      onClick={onClick}
      style={{
        // Consumed by the hover handlers below so they don't need to know the
        // active scheme either.
        ['--catalog-border' as string]: 'light-dark(rgba(15,23,42,0.10), rgba(255,255,255,0.08))',
        ['--catalog-border-hover' as string]: 'light-dark(rgba(37,99,235,0.40), rgba(96,165,250,0.45))',
        ['--catalog-shadow-hover' as string]: 'light-dark(0 18px 44px rgba(15,23,42,0.13), 0 18px 44px rgba(2,6,23,0.55))',
        position: 'relative',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        border: '1px solid var(--catalog-border)',
        background: 'light-dark(linear-gradient(160deg, #ffffff 0%, #f6f8fc 100%), linear-gradient(160deg, rgba(30,34,48,0.55) 0%, rgba(13,15,23,0.6) 100%))',
        cursor: onClick ? 'pointer' : 'default',
        transition: 'transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease',
        ...style,
      }}
      onMouseEnter={interactive ? (e) => {
        const el = e.currentTarget as HTMLElement;
        el.style.transform = 'translateY(-3px)';
        el.style.borderColor = 'var(--catalog-border-hover)';
        el.style.boxShadow = 'var(--catalog-shadow-hover)';
      } : undefined}
      onMouseLeave={interactive ? (e) => {
        const el = e.currentTarget as HTMLElement;
        el.style.transform = 'translateY(0)';
        el.style.borderColor = 'var(--catalog-border)';
        el.style.boxShadow = 'none';
      } : undefined}
    >
      {/* Accent hairline along the top edge */}
      <div
        aria-hidden
        style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: 2,
          background: `linear-gradient(90deg, transparent, ${accent}, transparent)`,
          opacity: 0.7,
        }}
      />
      {children}
    </Card>
  );
}
