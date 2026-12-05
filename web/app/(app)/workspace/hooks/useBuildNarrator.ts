'use client';

/**
 * Build narrator state — drives the build pane's "Codebase" chat panel.
 *
 * Each narration cycle from `glueNarrate` becomes one chat bubble. The
 * stream model:
 *   `narration-start`   → push a new streaming bubble
 *   `narration-delta`   → append text to the active streaming bubble
 *   `narration`         → commit the streaming bubble with final text
 *
 * Bubbles persist across the build so the user can scroll back and see
 * what the narrator said earlier, instead of only the most-recent line.
 *
 * Reset on new build (the WorkspaceContext calls `reset()` from the
 * same signal that resets the task list — both are ephemeral
 * per-build UI state).
 */

import { useCallback, useRef, useState } from 'react';

export interface NarratorMessage {
  id: string;
  text: string;
  ts: number;
  /**
   * 'narrator' = backend Glue voice (assistant bubble, left-aligned).
   * 'user'     = the user's question typed into the chat (right-aligned).
   * 'governor' = upper-harness chrome — when the governor nudges or
   *              stops the model, the chat surfaces it as a small
   *              system-style line so the user sees what the harness
   *              decided. Always 'final', no avatar, distinct styling.
   */
  role: 'narrator' | 'user' | 'governor';
  status: 'streaming' | 'final';
  /** For governor messages: which kind ('nudge' | 'stop') and reason. */
  governor?: { kind: 'nudge' | 'stop'; reason: string };
  /**
   * Per-delta chunks captured as the narration streams in. Each entry
   * is one delta the backend sent — the chat panel renders these as
   * individual spans so each token can fade in on mount (Google-style
   * progressive reveal). `text` is the same content concatenated, kept
   * for plain-text consumers (search, copy, screenshots).
   */
  chunks?: { key: string; text: string }[];
}

export function useBuildNarrator() {
  const [messages, setMessages] = useState<NarratorMessage[]>([]);
  const streamingIdRef = useRef<string | null>(null);
  const counterRef = useRef(0);

  const newId = useCallback(() => {
    counterRef.current += 1;
    return `n${Date.now()}-${counterRef.current}`;
  }, []);

  const handleNarrationStart = useCallback(() => {
    const id = newId();
    streamingIdRef.current = id;
    setMessages((prev) => [...prev, {
      id, text: '', ts: Date.now(), role: 'narrator', status: 'streaming', chunks: [],
    }]);
  }, [newId]);

  const handleNarrationDelta = useCallback((data: unknown) => {
    const payload = data as { text?: unknown } | null;
    const delta = typeof payload?.text === 'string' ? payload.text : '';
    if (!delta) return;
    let activeId = streamingIdRef.current;
    if (!activeId) {
      // Stray delta with no preceding start — adopt as a fresh streaming
      // bubble so the user still sees the text.
      activeId = newId();
      streamingIdRef.current = activeId;
      setMessages((prev) => [...prev, {
        id: activeId!, text: '', ts: Date.now(), role: 'narrator', status: 'streaming', chunks: [],
      }]);
    }
    const chunkKey = newId();
    setMessages((prev) =>
      prev.map((m) =>
        m.id === activeId
          ? {
              ...m,
              text: m.text + delta,
              chunks: [...(m.chunks ?? []), { key: chunkKey, text: delta }],
            }
          : m,
      ),
    );
  }, [newId]);

  const handleNarrationFinal = useCallback((data: unknown) => {
    const payload = data as { text?: unknown } | null;
    const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
    if (!text) {
      // Final with no text — drop the in-flight streaming bubble so we
      // don't leave an empty message in the chat.
      const id = streamingIdRef.current;
      if (id) {
        setMessages((prev) => prev.filter((m) => m.id !== id));
        streamingIdRef.current = null;
      }
      return;
    }
    const id = streamingIdRef.current;
    if (id) {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m;
          // If we never saw deltas (provider didn't stream this one),
          // synthesize a single chunk from the final text so the bubble
          // still gets the per-token fade-in animation.
          const haveChunks = (m.chunks?.length ?? 0) > 0;
          return {
            ...m,
            text,
            status: 'final' as const,
            chunks: haveChunks ? m.chunks : [{ key: newId(), text }],
          };
        }),
      );
      streamingIdRef.current = null;
    } else {
      setMessages((prev) => [...prev, {
        id: newId(), text, ts: Date.now(), role: 'narrator', status: 'final',
        chunks: [{ key: newId(), text }],
      }]);
    }
  }, [newId]);

  /**
   * Append a user-typed question to the chat. Returns the message id
   * so callers can correlate it with the answer if needed. The actual
   * server roundtrip is handled by the caller (typically via ws.safeSend).
   */
  const appendUserMessage = useCallback((text: string): string => {
    const trimmed = text.trim();
    if (!trimmed) return '';
    const id = newId();
    setMessages((prev) => [...prev, {
      id, text: trimmed, ts: Date.now(), role: 'user', status: 'final',
    }]);
    return id;
  }, [newId]);

  /**
   * Surface a governor event (nudge or stop) as a system bubble in
   * the chat. Backend emits these from buildEventProcessor when the
   * upper-harness intervenes.
   */
  const handleGovernorEvent = useCallback((data: unknown) => {
    const payload = data as {
      kind?: string;
      reason?: string;
      message?: string;
    } | null;
    const kind = payload?.kind === 'stop' ? 'stop' : 'nudge';
    // Don't surface harness "nudge" chatter (the model-isn't-doing-X prods) in
    // the build feed — it reads as the build struggling. The forward-moving
    // narration already keeps the feed alive; only a terminal 'stop' is shown.
    if (kind === 'nudge') return;
    const reason = typeof payload?.reason === 'string' ? payload.reason : 'unknown';
    const text = typeof payload?.message === 'string' ? payload.message.trim() : '';
    if (!text) return;
    setMessages((prev) => [...prev, {
      id: newId(),
      text,
      ts: Date.now(),
      role: 'governor',
      status: 'final',
      governor: { kind, reason },
    }]);
  }, [newId]);

  const reset = useCallback(() => {
    setMessages([]);
    streamingIdRef.current = null;
  }, []);

  return {
    messages,
    handleNarrationStart,
    handleNarrationDelta,
    handleNarrationFinal,
    appendUserMessage,
    handleGovernorEvent,
    reset,
  };
}
