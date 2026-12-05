'use client';

import { useEffect } from 'react';
import { isChunkLoadError, reloadOnceForStaleChunk } from '@/lib/chunkLoadRecovery';

export function ChunkLoadRecovery() {
  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      if (!isChunkLoadError(event.error) && !isChunkLoadError(event)) return;
      event.preventDefault();
      reloadOnceForStaleChunk({ source: 'global-error-listener' });
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (!isChunkLoadError(event.reason)) return;
      event.preventDefault();
      reloadOnceForStaleChunk({ source: 'global-unhandled-rejection' });
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  return null;
}
