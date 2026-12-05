'use client';

/**
 * ProgressOrb — circular build-progress indicator for Easy Mode, styled
 * after the Android charging-circle animation.
 *
 * A fixed-size ring fills clockwise as build time elapses (percentage in the
 * center), with a continuously-sweeping charge shimmer and a glowing leading
 * dot at the progress tip. Pure CSS + SVG — no WebGL — so it stays smooth on
 * phones and respects prefers-reduced-motion.
 *
 * Clicking the orb fires onToggle so the caller can show/hide build details.
 */

import React, { useEffect, useRef, useMemo } from 'react';

interface ProgressOrbProps {
  stepCount?: number;
  /** Timestamp (ms) when the build started — used for time-based progress. */
  buildStartedAt?: number;
  /** Has the backend confirmed the build is alive (any progress event)? */
  buildAlive?: boolean;
  isDark?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  /** Real completed/total task ratio. Omit when no measurable work exists. */
  progressLabel?: string | null;
}

// Ambient floor while we're waiting for the backend's first event. The orb
// crawls up to this and plateaus instead of climbing to 95% on a dead
// stream — telling the user "I'm here" without lying about progress.
const AMBIENT_FLOOR_PCT = 8;

export function ProgressOrb({
  stepCount = 0,
  buildStartedAt,
  buildAlive = false,
  isDark = true,
  expanded = false,
  onToggle,
  progressLabel,
}: ProgressOrbProps) {
  // ── Time-based progress with logarithmic curve ──
  // Once the backend is alive, use elapsed time on a logarithmic curve:
  //   0–30s   → 0–30%   (fast early feedback)
  //   30–120s → 30–60%  (steady middle)
  //   2–5min  → 60–80%  (slower)
  //   5–15min → 80–92%  (crawl)
  //   >15min  → 92–95%  (never hits 100)
  const elapsedMs = buildStartedAt ? Date.now() - buildStartedAt : 0;
  const elapsedSec = elapsedMs / 1000;

  let rawPct: number;
  if (buildStartedAt && elapsedSec > 0) {
    const tau = 30;
    const k = 18;
    const timePct = Math.min(k * Math.log(1 + elapsedSec / tau), 95);
    const stepBonus = Math.min(stepCount * 0.8, 10);
    rawPct = Math.min(Math.round(timePct + stepBonus), 95);
    // Until the backend confirms a real event has arrived, hold at an
    // ambient floor. Otherwise the orb climbs to 18%+ on a silent stream
    // and the user thinks work is happening when nothing is.
    if (!buildAlive && stepCount === 0) {
      rawPct = Math.min(rawPct, AMBIENT_FLOOR_PCT);
    }
  } else if (stepCount > 0) {
    rawPct = Math.min(Math.round((stepCount / 40) * 95), 95);
  } else {
    rawPct = 0;
  }

  // Monotonic display — never let the rendered pct decrease within a
  // single build. The state machine resets buildStartedAt at build
  // boundaries (complete/abort), and the ref resets with it.
  const maxPctRef = useRef(0);
  const lastBuildStartRef = useRef<number | undefined>(buildStartedAt);
  if (lastBuildStartRef.current !== buildStartedAt) {
    lastBuildStartRef.current = buildStartedAt;
    maxPctRef.current = 0;
  }
  if (rawPct > maxPctRef.current) {
    maxPctRef.current = rawPct;
  }
  const pct = maxPctRef.current;

  // Re-render every 2s to update the time-based progress
  const [, setTick] = React.useState(0);
  useEffect(() => {
    if (!buildStartedAt) return;
    const id = setInterval(() => setTick((t) => t + 1), 2000);
    return () => clearInterval(id);
  }, [buildStartedAt]);

  // ── SVG ring geometry ──
  const size = 168;
  const stroke = 8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  // ── Palette ──
  const accent = isDark ? '#3b82f6' : '#2563eb';
  const trackColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)';
  const textColor = isDark ? 'rgba(255,255,255,0.96)' : 'rgba(0,0,0,0.85)';

  // ── Particles drawn inward from the ring ──
  // Deterministic configs (no Math.random — stable across the 2s re-render
  // tick). Each particle animates from the ring's inner edge toward the
  // center along a fixed heading; staggered delays make a steady stream.
  const particleColors = isDark
    ? ['#60a5fa', '#7dd3fc', '#a78bfa', '#38bdf8', '#93c5fd']
    : ['#2563eb', '#0ea5e9', '#7c3aed', '#0284c7', '#3b82f6'];
  const particles = useMemo(() => {
    const N = 48;
    return Array.from({ length: N }, (_, i) => {
      // Spread headings around the full circle with a little jitter so they
      // don't form visible spokes.
      const angle = (i / N) * Math.PI * 2 + (i % 3) * 0.2;
      // Android-charger style: each particle spawns exactly at the ring's
      // INNER edge and is drawn toward the center, fading out about halfway in.
      const innerEdge = radius - stroke / 2;     // inner edge of the ring (≈76px)
      const startDist = innerEdge - (i % 3);     // at/just inside the ring, never outside
      const endDist = 36 + (i % 3) * 8;          // 36–52px, ~halfway in
      return {
        sx: Math.round(Math.cos(angle) * startDist),
        sy: Math.round(Math.sin(angle) * startDist),
        ex: Math.round(Math.cos(angle) * endDist),
        ey: Math.round(Math.sin(angle) * endDist),
        delay: +((i / N) * 1.8).toFixed(2),
        duration: +(1.4 + (i % 5) * 0.34).toFixed(2), // 1.4–2.8s, faster
        color: particleColors[i % particleColors.length],
        sizePx: +(1.2 + (i % 3) * 0.7).toFixed(1), // 1.2–2.6px, tiny
      };
    });
    // particleColors only flips with isDark; recompute then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark]);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onToggle?.(); }}
      style={{
        position: 'relative',
        width: size,
        height: size,
        cursor: onToggle ? 'pointer' : 'default',
      }}
      className="easy-charge-orb focus-visible-ring"
      title={expanded ? 'Hide build details' : 'Show build details'}
    >
      {/* Breathing glow behind the ring */}
      <div
        className="easy-charge-glow"
        style={{
          background: `radial-gradient(circle, ${isDark ? 'rgba(59,130,246,0.30)' : 'rgba(37,99,235,0.20)'} 0%, transparent 70%)`,
        }}
      />

      {/* Static track + real progress arc */}
      <svg
        width={size}
        height={size}
        style={{ position: 'absolute', top: 0, left: 0, transform: 'rotate(-90deg)' }}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={accent}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.8s cubic-bezier(0.4,0,0.2,1)' }}
        />
      </svg>

      {/* Particles streaming outward from the center */}
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' }}>
        {particles.map((p, i) => (
          <span
            key={i}
            className="easy-particle"
            style={{
              left: '50%',
              top: '50%',
              width: p.sizePx,
              height: p.sizePx,
              background: p.color,
              boxShadow: `0 0 ${p.sizePx * 2}px ${p.color}`,
              animationDelay: `${p.delay}s`,
              animationDuration: `${p.duration}s`,
              '--psx': `${p.sx}px`,
              '--psy': `${p.sy}px`,
              '--pex': `${p.ex}px`,
              '--pey': `${p.ey}px`,
            } as React.CSSProperties}
          />
        ))}
      </div>

      {/* Center content — only show a percentage when it comes from real task
          completion. The ring remains a time/activity animation, not an ETA. */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            fontSize: progressLabel ? 38 : 24,
            fontWeight: 700,
            color: textColor,
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1,
          }}
        >
          {progressLabel || 'Building'}
        </span>
      </div>
    </div>
  );
}
