'use client';

/**
 * Live "what's happening right now" line for an in-progress build.
 *
 * When a concrete tool is running we show its friendly line ("✏️ Writing
 * App.tsx"); between steps we rotate a warm thinking verb ("Wiring things
 * up…"). Always shows elapsed time. This is the moving, human heartbeat of the
 * build — our take on Claude Code's spinner status line.
 */
import { useEffect, useRef, useState } from 'react';
import { Box, Loader, Text } from '@mantine/core';
import { thinkingVerb } from './toolStatus';

interface LiveStatusLineProps {
  active: boolean;
  startedAt?: number | null;
  /** Friendly line for the tool currently running, e.g. "Writing App.tsx". */
  currentAction?: string | null;
  /** Glyph for the current action (from toolGlyph). */
  glyph?: string | null;
  /** Extra right-aligned metrics, e.g. "14 files · 0 errors". */
  metrics?: string | null;
  isDark?: boolean;
  accent?: string;
  compact?: boolean;
}

function fmtElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export function LiveStatusLine({
  active,
  startedAt,
  currentAction,
  glyph,
  metrics,
  isDark = false,
  accent = '#6366f1',
  compact = false,
}: LiveStatusLineProps) {
  const [tick, setTick] = useState(0);
  const seedRef = useRef<number | null>(null);
  if (seedRef.current === null) seedRef.current = Math.floor(Math.random() * 1000);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [active]);

  if (!active) return null;

  const elapsed = startedAt ? fmtElapsed(Date.now() - startedAt) : null;
  // A concrete tool action is more informative than a generic verb; fall back
  // to a warm verb (rotating every ~3s) when nothing specific is running.
  const verb = thinkingVerb((seedRef.current ?? 0) + Math.floor(tick / 3));
  const dots = '.'.repeat((tick % 3) + 1);
  const showAction = !!currentAction;
  const label = showAction ? currentAction : `${verb}${dots}`;
  const muted = isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.45)';

  return (
    <Box style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
      <Loader size={compact ? 12 : 14} color={accent} type="dots" style={{ flexShrink: 0 }} />
      {showAction && glyph ? <span style={{ fontSize: 13, flexShrink: 0 }}>{glyph}</span> : null}
      <Text
        size={compact ? 'xs' : 'sm'}
        style={{
          color: isDark ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.78)',
          fontWeight: 500,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </Text>
      {(elapsed || metrics) && (
        <Text size="xs" style={{ color: muted, flexShrink: 0, fontVariantNumeric: 'tabular-nums', marginLeft: 'auto' }}>
          {[elapsed, metrics].filter(Boolean).join('  ·  ')}
        </Text>
      )}
    </Box>
  );
}
