'use client';

import { useState, useCallback, useEffect, useRef, type RefObject } from 'react';

const ZOOM_SNAPS = [25, 50, 75, 100, 125, 150, 200, 300, 400];
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

export interface ZoomState {
  zoom: number;
  panX: number;
  panY: number;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  fitToViewport: () => void;
  zoomPct: number;
  containerStyle: React.CSSProperties;
  innerStyle: React.CSSProperties;
  onWheel: (e: React.WheelEvent) => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  isPanning: boolean;
}

/**
 * Zoom and pan state for the preview iframe container.
 * Uses CSS transforms on a wrapper div — the iframe stays at natural size.
 */
export function useZoom(active: boolean, containerRef?: RefObject<HTMLDivElement | null>): ZoomState {
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [isPanning, setIsPanning] = useState(false);
  const panStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

  const snapToNearest = (z: number) => {
    const pct = Math.round(z * 100);
    for (const snap of ZOOM_SNAPS) {
      if (Math.abs(pct - snap) <= 3) return snap / 100;
    }
    return z;
  };

  const zoomIn = useCallback(() => {
    setZoom((z) => {
      const pct = Math.round(z * 100);
      const next = ZOOM_SNAPS.find((s) => s > pct) ?? ZOOM_SNAPS[ZOOM_SNAPS.length - 1]!;
      return next! / 100;
    });
  }, []);

  const zoomOut = useCallback(() => {
    setZoom((z) => {
      const pct = Math.round(z * 100);
      const next = [...ZOOM_SNAPS].reverse().find((s) => s < pct) ?? ZOOM_SNAPS[0]!;
      return next! / 100;
    });
  }, []);

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPanX(0);
    setPanY(0);
  }, []);

  const fitToViewport = useCallback(() => {
    setZoom(1);
    setPanX(0);
    setPanY(0);
  }, []);

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!active) return;
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setZoom((z) => snapToNearest(clampZoom(z + delta)));
  }, [active]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (!active) return;
    setIsPanning(true);
    panStart.current = { x: e.clientX, y: e.clientY, panX, panY };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }, [active, panX, panY]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!isPanning) return;
    const dx = e.clientX - panStart.current.x;
    const dy = e.clientY - panStart.current.y;
    setPanX(panStart.current.panX + dx / zoom);
    setPanY(panStart.current.panY + dy / zoom);
  }, [isPanning, zoom]);

  const onPointerUp = useCallback(() => {
    setIsPanning(false);
  }, []);

  // Keyboard shortcuts (available in all modes when zoom hook is mounted)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomIn(); }
      else if (e.key === '-') { e.preventDefault(); zoomOut(); }
      else if (e.key === '0') { e.preventDefault(); resetZoom(); }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [zoomIn, zoomOut, resetZoom]);

  // Reset on deactivation
  useEffect(() => {
    if (!active && zoom !== 1) { resetZoom(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const isZoomed = zoom !== 1 || panX !== 0 || panY !== 0;

  const containerStyle: React.CSSProperties = {
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
    height: '100%',
    cursor: active ? (isPanning ? 'grabbing' : 'grab') : undefined,
  };

  const innerStyle: React.CSSProperties = isZoomed ? {
    transform: `scale(${zoom}) translate(${panX}px, ${panY}px)`,
    transformOrigin: '0 0',
    width: `${100 / zoom}%`,
    height: `${100 / zoom}%`,
  } : {
    width: '100%',
    height: '100%',
  };

  return {
    zoom,
    panX,
    panY,
    zoomIn,
    zoomOut,
    resetZoom,
    fitToViewport,
    zoomPct: Math.round(zoom * 100),
    containerStyle,
    innerStyle,
    onWheel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    isPanning,
  };
}
