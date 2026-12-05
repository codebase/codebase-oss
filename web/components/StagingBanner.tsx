'use client';

import { Box } from '@mantine/core';

export function StagingBanner() {
  // Check if staging banner should be shown
  const showBanner = process.env.NEXT_PUBLIC_STAGING_BANNER === 'true';

  if (!showBanner) {
    return null;
  }

  return (
    <Box
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 1,
        overflow: 'hidden',
      }}
    >
      <Box
        style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%) rotate(-45deg)',
          fontSize: '4rem',
          fontWeight: 900,
          color: 'rgba(239, 68, 68, 0.15)',
          textTransform: 'uppercase',
          letterSpacing: '0.5rem',
          whiteSpace: 'nowrap',
          userSelect: 'none',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        STAGING ENVIRONMENT
      </Box>
    </Box>
  );
}

