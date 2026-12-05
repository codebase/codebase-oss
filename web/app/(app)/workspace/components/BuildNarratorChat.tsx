'use client';

/**
 * BuildNarratorChat — the side-chat-shaped panel showing the narrator's
 * voice during a build. Read-only: each Glue narration cycle renders
 * as one bubble; the latest streaming message gets a blinking cursor.
 *
 * Persona: "Codebase" — the platform's voice during builds. Not the
 * frontier model (which is doing the work in the background) and never
 * exposes the internal "Glue" naming.
 *
 * Mid-build interaction (typing back at the model) lives in the main
 * chat input on the left — typing during a build surfaces an Interrupt
 * button there. We removed the inline input here so there's only one
 * place to "talk to the build."
 *
 * Empty state: returns null. The build pane decides when to render
 * this panel; we don't want a "Codebase is thinking…" placeholder
 * cluttering the view before the first narration arrives.
 */

import { Box, Stack, Text } from '@mantine/core';
import { IconHandFinger } from '@tabler/icons-react';
import type { ColorScheme } from '../types';
import type { NarratorMessage } from '../hooks/useBuildNarrator';

interface BuildNarratorChatProps {
  messages: NarratorMessage[];
  colors: ColorScheme;
  isDark: boolean;
  showHeader?: boolean;
  withBorder?: boolean;
}

export function BuildNarratorChat({
  messages,
  colors,
  isDark,
  showHeader = true,
  withBorder = true,
}: BuildNarratorChatProps) {
  // No internal scroll: the parent build pane provides a single
  // scrollbar for the entire right panel, so the bubbles flow in
  // normal document order and the parent auto-pins to the bottom
  // on new content.
  if (messages.length === 0) return null;

  return (
    <Box
      style={{
        borderBottom: withBorder ? `1px solid ${colors.border}` : 'none',
        background: isDark ? 'rgba(99,102,241,0.04)' : 'rgba(99,102,241,0.025)',
      }}
    >
      {showHeader && (
        <Box style={{ padding: '12px 16px 6px 16px' }}>
          <Text
            size="xs"
            fw={600}
            c={colors.textMuted}
            tt="uppercase"
            style={{ letterSpacing: 0 }}
          >
            Codebase
          </Text>
        </Box>
      )}

      <Stack gap={10} style={{ padding: showHeader ? '0 16px 12px 16px' : '12px 16px' }}>
        {[...messages].reverse().map((m) => (
          <NarratorBubble key={m.id} message={m} colors={colors} isDark={isDark} />
        ))}
      </Stack>

      <NarratorStyles />
    </Box>
  );
}

/* ─── One bubble ──────────────────────────────────────────────────── */

interface NarratorBubbleProps {
  message: NarratorMessage;
  colors: ColorScheme;
  isDark: boolean;
}

export function narrationProse(text: string): string {
  const tags = ['<function_calls', '<invoke', '<parameter', '<tool_call', '<think', '<analysis', '<|'];
  const openers = tags.flatMap(tag => [tag, tag.replace('<', '&lt;')]);
  const lower = text.toLowerCase();
  let end = text.length;
  for (const opener of openers) {
    const index = lower.indexOf(opener);
    if (index >= 0) end = Math.min(end, index);
    // Also hold a split opener, before its next chunk can identify the tag.
    for (const marker of ['<', '&']) {
      const partial = lower.lastIndexOf(marker);
      if (partial >= 0 && opener.startsWith(lower.slice(partial))) end = Math.min(end, partial);
    }
  }
  return text.slice(0, end);
}

export function NarratorBubble({ message, colors, isDark }: NarratorBubbleProps) {
  const isUser = message.role === 'user';
  const isGovernor = message.role === 'governor';
  const isStreaming = message.status === 'streaming';

  if (isGovernor) {
    // System-style line. Pointing-finger glyph in the Avatar slot so the
    // user reads it as "the platform stepping in" rather than as a
    // speaker. Italicized, muted bubble background.
    const isStop = message.governor?.kind === 'stop';
    const accentColor = isStop ? '#ef4444' : '#a855f7';
    return (
      <Box
        style={{
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          animation: 'narratorBubbleEnter 280ms cubic-bezier(0.16, 1, 0.3, 1) both',
        }}
      >
        <GovernorIcon accentColor={accentColor} />
        <Box
          style={{
            flex: 1,
            minWidth: 0,
            padding: '8px 12px',
            borderRadius: 8,
            borderBottomLeftRadius: 2,
            background: isDark ? 'rgba(168,85,247,0.06)' : 'rgba(168,85,247,0.04)',
            border: `1px solid ${isStop ? 'rgba(239,68,68,0.30)' : 'rgba(168,85,247,0.22)'}`,
          }}
        >
          <Text
            size="sm"
            c={colors.textMuted}
            style={{
              lineHeight: 1.55,
              fontStyle: 'italic',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {message.text}
          </Text>
        </Box>
      </Box>
    );
  }

  if (isUser) {
    // Right-aligned user bubble — distinct color, no avatar.
    return (
      <Box
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          animation: 'narratorBubbleEnter 280ms cubic-bezier(0.16, 1, 0.3, 1) both',
        }}
      >
        <Box
          style={{
            maxWidth: '78%',
            padding: '8px 12px',
            borderRadius: 8,
            borderBottomRightRadius: 2,
            background: isDark
              ? 'linear-gradient(135deg, rgba(99,102,241,0.32), rgba(59,130,246,0.32))'
              : 'linear-gradient(135deg, rgba(99,102,241,0.10), rgba(59,130,246,0.10))',
            border: `1px solid ${isDark ? 'rgba(99,102,241,0.40)' : 'rgba(99,102,241,0.25)'}`,
          }}
        >
          <Text
            size="sm"
            c={colors.text}
            style={{ lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
          >
            {message.text}
          </Text>
        </Box>
      </Box>
    );
  }

  // Per-token fade-in: each chunk is a span with a CSS animation that
  // runs on mount. New chunks appended while streaming animate in;
  // already-mounted ones don't re-animate. Falls back to plain text if
  // the message never had chunks (legacy / synthesized).
  const text = narrationProse(message.text);
  let remaining = text.length;
  const chunks = message.chunks?.map(chunk => {
    const visible = chunk.text.slice(0, remaining);
    remaining -= visible.length;
    return { ...chunk, text: visible };
  }).filter(chunk => chunk.text);
  const renderText = (isStreaming && chunks && chunks.length > 0)
    ? chunks.map((c) => (
        <Box
          key={c.key}
          component="span"
          style={{
            display: 'inline',
            animation: 'narratorChunkFade 320ms cubic-bezier(0.16, 1, 0.3, 1) both',
          }}
        >
          {c.text}
        </Box>
      ))
    : text;

  return (
    <Box
      style={{
        display: 'flex',
        gap: 10,
        alignItems: 'center',
        animation: 'narratorBubbleEnter 280ms cubic-bezier(0.16, 1, 0.3, 1) both',
      }}
    >
      <Avatar isStreaming={isStreaming} />
      <Box
        style={{
          flex: 1,
          minWidth: 0,
          padding: '8px 12px',
          borderRadius: 8,
          borderBottomLeftRadius: 2,
          background: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
          border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'}`,
        }}
      >
        <Text
          size="sm"
          c={colors.text}
          style={{ lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
        >
          {renderText}
          {isStreaming && (
            <Box
              component="span"
              style={{
                display: 'inline-block',
                width: 2,
                height: 13,
                marginLeft: 2,
                verticalAlign: 'text-bottom',
                background: colors.accent,
                animation: 'narratorCursorBlink 0.9s step-end infinite',
              }}
            />
          )}
        </Text>
      </Box>
    </Box>
  );
}

/* ─── Avatar ──────────────────────────────────────────────────────── */

/**
 * Codebase avatar — the same pixel-art "C" logo used in the workspace
 * top-left (see WorkspacePage), rendered white-on-gradient inside the
 * avatar circle. Keeping it identical so the persona reads consistent
 * across the UI.
 */
function Avatar({ isStreaming }: { isStreaming: boolean }) {
  return (
    <Box
      style={{
        width: 26,
        height: 26,
        flexShrink: 0,
        borderRadius: '50%',
        background: 'linear-gradient(135deg, #6366f1, #3b82f6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: isStreaming
          ? '0 0 0 2px rgba(99, 102, 241, 0.25)'
          : '0 1px 2px rgba(0,0,0,0.15)',
        animation: isStreaming ? 'narratorAvatarPulse 1.8s ease-in-out infinite' : undefined,
      }}
      role="img"
      aria-label="Codebase"
    >
      <svg width="14" height="14" viewBox="7 6 6 7" shapeRendering="crispEdges">
        <rect width="1" height="1" x="9"  y="7"  fill="#fff" />
        <rect width="1" height="1" x="10" y="7"  fill="#fff" />
        <rect width="1" height="1" x="11" y="7"  fill="#fff" />
        <rect width="1" height="1" x="8"  y="8"  fill="#fff" />
        <rect width="1" height="1" x="8"  y="9"  fill="#fff" />
        <rect width="1" height="1" x="8"  y="10" fill="#fff" />
        <rect width="1" height="1" x="9"  y="11" fill="#fff" />
        <rect width="1" height="1" x="10" y="11" fill="#fff" />
        <rect width="1" height="1" x="11" y="11" fill="#fff" />
      </svg>
    </Box>
  );
}

/* ─── Governor icon ───────────────────────────────────────────────── */

function GovernorIcon({ accentColor }: { accentColor: string }) {
  return (
    <Box
      style={{
        width: 26,
        height: 26,
        flexShrink: 0,
        borderRadius: '50%',
        background: `linear-gradient(135deg, ${accentColor}, ${accentColor}cc)`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 1px 2px rgba(0,0,0,0.15)',
      }}
      aria-label="Build governor"
    >
      <IconHandFinger
        size={16}
        stroke={2}
        color="#fff"
        style={{ transform: 'rotate(90deg)' }}
      />

    </Box>
  );
}

/* ─── Inline keyframes ────────────────────────────────────────────── */

export function NarratorStyles() {
  return (
    <style>{`
      @keyframes narratorBubbleEnter {
        from { opacity: 0; transform: translateY(4px); }
        to   { opacity: 1; transform: translateY(0); }
      }
      @keyframes narratorCursorBlink {
        0%, 100% { opacity: 1; }
        50% { opacity: 0; }
      }
      @keyframes narratorAvatarPulse {
        0%, 100% { box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }
        50%      { box-shadow: 0 0 0 5px rgba(99, 102, 241, 0.10); }
      }
      @keyframes narratorChunkFade {
        from { opacity: 0; filter: blur(2px); }
        to   { opacity: 1; filter: blur(0); }
      }
    `}</style>
  );
}
