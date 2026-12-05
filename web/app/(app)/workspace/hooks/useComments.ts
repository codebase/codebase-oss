'use client';

import { useState, useCallback, useEffect } from 'react';

export interface PreviewComment {
  id: string;
  xPct: number;
  yPct: number;
  text: string;
  author: string;
  authorColor?: string;
  createdAt: number;
  resolved: boolean;
  replies?: Array<{ id: string; text: string; author: string; authorColor?: string; createdAt: number }>;
}

const STORAGE_KEY_PREFIX = 'codebase:comments:';

export interface RemoteAnnotation {
  annotationId?: string;
  commentId?: string;
  x: number;
  y: number;
  content: string;
  displayName?: string;
  avatarColor?: string;
  createdAt?: number;
  status?: 'open' | 'resolved';
  resolvedBy?: string;
  replies?: Array<{
    id?: string;
    userId?: string;
    displayName?: string;
    avatarColor?: string;
    content: string;
    createdAt?: number;
  }>;
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function loadComments(projectId: string): PreviewComment[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFIX + projectId);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveComments(projectId: string, comments: PreviewComment[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_PREFIX + projectId, JSON.stringify(comments));
  } catch { /* quota exceeded */ }
}

/**
 * Comment CRUD with localStorage persistence + optional WS broadcast for
 * multiplayer. When `wsSend` is provided, comment mutations are broadcast
 * to all connected clients. Incoming WS messages are handled by calling
 * the `receiveRemote*` methods.
 */
export function useComments(projectId: string | null | undefined, wsSend?: (payload: Record<string, unknown>) => unknown) {
  const [comments, setComments] = useState<PreviewComment[]>([]);

  useEffect(() => {
    if (projectId) setComments(loadComments(projectId));
    else setComments([]);
  }, [projectId]);

  useEffect(() => {
    if (projectId) saveComments(projectId, comments);
  }, [projectId, comments]);

  const addComment = useCallback((xPct: number, yPct: number, text: string, author = 'anonymous', authorColor?: string) => {
    const comment: PreviewComment = {
      id: generateId(), xPct, yPct, text, author, authorColor, createdAt: Date.now(), resolved: false,
    };
    setComments((prev) => [...prev, comment]);
    // Broadcast to multiplayer peers
    wsSend?.({ type: 'annotation-create', x: xPct, y: yPct, page: '/', content: text, projectId, commentId: comment.id });
    return comment;
  }, [wsSend, projectId]);

  const addReply = useCallback((commentId: string, text: string, author = 'anonymous', authorColor?: string) => {
    const reply = { id: generateId(), text, author, authorColor, createdAt: Date.now() };
    setComments((prev) => prev.map((c) =>
      c.id === commentId ? { ...c, replies: [...(c.replies || []), reply] } : c,
    ));
    wsSend?.({ type: 'annotation-reply', annotationId: commentId, content: text });
  }, [wsSend]);

  const updateComment = useCallback((id: string, text: string) => {
    const reply = { id: generateId(), text, author: 'You', createdAt: Date.now() };
    setComments((prev) => prev.map((c) =>
      c.id === id ? { ...c, replies: [...(c.replies || []), reply] } : c,
    ));
    wsSend?.({ type: 'annotation-reply', annotationId: id, content: text });
  }, [wsSend]);

  const deleteComment = useCallback((id: string) => {
    setComments((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (projectId && next.length === 0) {
        try { localStorage.removeItem(STORAGE_KEY_PREFIX + projectId); } catch { /* private browsing */ }
      }
      return next;
    });
  }, [projectId]);

  const resolveComment = useCallback((id: string) => {
    setComments((prev) => prev.map((c) => c.id === id ? { ...c, resolved: !c.resolved } : c));
    wsSend?.({ type: 'annotation-resolve', annotationId: id });
  }, [wsSend]);

  // ── Receive remote mutations from other clients ──
  const receiveRemoteAdd = useCallback((data: RemoteAnnotation) => {
    const comment: PreviewComment = {
      id: data.commentId || data.annotationId || generateId(),
      xPct: data.x, yPct: data.y,
      text: data.content,
      author: data.displayName || 'anonymous',
      authorColor: data.avatarColor,
      createdAt: data.createdAt || Date.now(),
      resolved: data.status === 'resolved',
      replies: data.replies?.map((reply) => ({
        id: reply.id || generateId(),
        text: reply.content,
        author: reply.displayName || reply.userId || 'anonymous',
        authorColor: reply.avatarColor,
        createdAt: reply.createdAt || Date.now(),
      })),
    };
    setComments((prev) => {
      if (prev.some((c) => c.id === comment.id)) {
        return prev.map((c) => c.id === comment.id ? { ...c, ...comment, replies: comment.replies || c.replies } : c);
      }
      return [...prev, comment];
    });
  }, []);

  const syncRemoteAnnotations = useCallback((annotations: RemoteAnnotation[]) => {
    for (const annotation of annotations) receiveRemoteAdd(annotation);
  }, [receiveRemoteAdd]);

  const receiveRemoteReply = useCallback((data: { annotationId: string; content: string; displayName?: string; avatarColor?: string; createdAt?: number }) => {
    const reply = { id: generateId(), text: data.content, author: data.displayName || 'anonymous', authorColor: data.avatarColor, createdAt: data.createdAt || Date.now() };
    setComments((prev) => prev.map((c) =>
      c.id === data.annotationId ? { ...c, replies: [...(c.replies || []), reply] } : c,
    ));
  }, []);

  const receiveRemoteResolve = useCallback((data: { annotationId: string }) => {
    setComments((prev) => prev.map((c) => c.id === data.annotationId ? { ...c, resolved: true } : c));
  }, []);

  const clearAll = useCallback(() => {
    setComments([]);
    if (projectId) {
      try { localStorage.removeItem(STORAGE_KEY_PREFIX + projectId); } catch { /* private browsing */ }
    }
  }, [projectId]);

  const unresolvedCount = comments.filter((c) => !c.resolved).length;

  return {
    comments, addComment, addReply, updateComment, deleteComment, resolveComment, clearAll, unresolvedCount,
    receiveRemoteAdd, receiveRemoteReply, receiveRemoteResolve, syncRemoteAnnotations,
  };
}
