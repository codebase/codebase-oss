'use client';

import { Notifications } from '@mantine/notifications';
import { useMantineColorScheme, useComputedColorScheme } from '@mantine/core';

export function ThemedNotifications() {
  useMantineColorScheme();
  const scheme = useComputedColorScheme('dark');
  const isDark = scheme === 'dark';

  return (
    <Notifications
      position="top-right"
      autoClose={4000}
      styles={{
        notification: {
          backgroundColor: isDark ? 'rgba(10, 10, 18, 0.92)' : 'rgba(255, 255, 255, 0.96)',
          backdropFilter: 'blur(16px)',
          border: isDark
            ? '1px solid rgba(255,255,255,0.08)'
            : '1px solid rgba(0,0,0,0.08)',
          borderRadius: 12,
          boxShadow: isDark
            ? '0 8px 24px rgba(0,0,0,0.5)'
            : '0 8px 24px rgba(15, 23, 42, 0.12)',
          color: isDark ? '#e5e5e5' : '#0f172a',
        },
      }}
    />
  );
}
