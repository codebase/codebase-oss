'use client';

import { useEffect, useState } from 'react';

/**
 * Whether to run heavy, continuous GPU effects (Aurora shaders, Particles
 * canvases). These thrash mobile GPUs and cause flashing/jank — Android
 * especially — so we only enable them on capable devices.
 *
 * Hydration-safe: returns `false` during SSR and the first client render
 * (so effect components render nothing on the server and on first paint),
 * then flips to `true` post-mount only when the device qualifies. Effect
 * components are absolutely-positioned decoration, so this never shifts layout.
 */
export function useRichEffects(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const small = window.matchMedia('(max-width: 820px)').matches;
    const lowCore = (navigator.hardwareConcurrency || 8) <= 4;
    setEnabled(!reduced && !small && !lowCore);
  }, []);
  return enabled;
}
