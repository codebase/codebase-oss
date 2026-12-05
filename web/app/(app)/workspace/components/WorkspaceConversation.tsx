'use client';

import { useEffect, useRef } from 'react';
import type { ColorScheme, Message } from '../types';
import type { NarratorMessage } from '../hooks/useBuildNarrator';
import { narrationProse, NarratorBubble, NarratorStyles } from './BuildNarratorChat';

export function conversationText(message: Message): string {
  if (message.role === 'user') return message.content;
  try {
    const value = JSON.parse(message.content);
    if (value && typeof value === 'object' && typeof value.type === 'string') {
      if (value.type === 'narration' && typeof value.text === 'string') return narrationProse(value.text);
      if (value.type === 'assistant-summary') {
        return ['keyFeatures', 'designApproach', 'structure'].flatMap(key => (
          Array.isArray(value.data?.[key]) ? value.data[key] : []
        )).filter((item): item is string => typeof item === 'string' && !!item.trim()).map(item => `- ${item}`).join('\n');
      }
      return [value.text, value.data?.subtitle, value.data?.title].find(item => typeof item === 'string' && item.trim()) || '';
    }
  } catch { /* Normal assistant replies are plain text. */ }
  return message.content;
}

export function WorkspaceConversation({ messages, narratorMessages = [], status, colors, isDark }: {
  messages: readonly Message[];
  narratorMessages?: readonly NarratorMessage[];
  status?: string;
  colors: ColorScheme;
  isDark: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);
  const narratorTexts = new Set(narratorMessages.map(message => message.text.trim()));
  const chatEntries = messages.flatMap(message => {
    const text = conversationText(message);
    if (!text.trim()) return [];
    try {
      const payload = JSON.parse(message.content);
      if (message.role === 'assistant' && payload.type === 'narration' && narratorTexts.has(text.trim())) return [];
    } catch { /* Plain chat prose. */ }
    return [{ kind: 'chat' as const, id: `chat:${message.id}`, at: Date.parse(message.timestamp) || 0, message, text }];
  });
  const entries = [
    ...chatEntries,
    ...narratorMessages.filter(message => message.text.trim() || message.status === 'streaming').map(message => ({
      kind: 'narration' as const, id: `narration:${message.id}`, at: message.ts, message,
    })),
  ].sort((a, b) => a.at - b.at);
  useEffect(() => {
    const element = viewport.current;
    if (element && followTail.current) element.scrollTop = element.scrollHeight;
  }, [messages, narratorMessages, status]);

  return (
    <div className="workspace-conversation" ref={viewport} role="log" aria-label="Build conversation" onScroll={() => {
      const element = viewport.current;
      if (element) followTail.current = element.scrollHeight - element.clientHeight - element.scrollTop < 64;
    }}>
      {entries.length === 0 && <div className="workspace-conversation-empty">New build</div>}
      {entries.map(entry => {
        if (entry.kind === 'narration') return (
          <article className="workspace-narrator-entry" key={entry.id} aria-label="Codebase build update" aria-busy={entry.message.status === 'streaming'}>
            <NarratorBubble message={entry.message} colors={colors} isDark={isDark} />
          </article>
        );
        const { message, text } = entry;
        return (
          <article className="workspace-message" data-role={message.role} key={entry.id}>
            <strong>{message.role === 'user' ? 'You' : 'Codebase'}</strong>
            <div>{text}</div>
          </article>
        );
      })}
      {narratorMessages.length > 0 && <NarratorStyles />}
      {status && <div className="workspace-conversation-status" role="status">{status}</div>}
    </div>
  );
}
