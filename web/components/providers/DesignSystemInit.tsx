'use client';

/**
 * Applies the persisted design system preset on initial mount.
 * Reads from localStorage and sets CSS custom properties on <html>.
 * Renders nothing — purely a side-effect component.
 */

import { useEffect } from 'react';
import { useMantineColorScheme } from '@mantine/core';
import { applyDesignSystem, getPersistedDesignSystem } from '@/lib/applyDesignSystem';

export function DesignSystemInit() {
  const { colorScheme } = useMantineColorScheme();

  useEffect(() => {
    const id = getPersistedDesignSystem();
    if (id && id !== 'base') {
      const scheme = colorScheme === 'auto'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : (colorScheme as 'light' | 'dark');
      applyDesignSystem(id, scheme);
    }
  }, [colorScheme]);

  return null;
}
