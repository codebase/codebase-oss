'use client';

/**
 * Q-55: Presence state management hook.
 *
 * Manages the list of active users, typing indicators, cursor positions,
 * file locks, and peer chat messages. All state is driven by WS events
 * dispatched from the wsHandlers/presenceHandlers module.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrawStroke } from './useDraw';

export interface PresenceUser {
  participantId?: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  role: string;
  joinedAt: number;
  cursor: { x: number; y: number; view: string; file?: string } | null;
}

export interface PeerChatMessage {
  userId: string;
  displayName: string;
  avatarColor: string;
  content: string;
  timestamp: number;
}

export interface FileLock {
  userId: string;
  displayName: string;
  file: string;
}

export interface AnnotationReplyData {
  annotationId: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  content: string;
  createdAt: number;
}

export interface Annotation {
  annotationId?: string;
  sessionId: string;
  createdBy: string;
  displayName: string;
  avatarColor: string;
  x: number;
  y: number;
  page: string;
  content: string;
  status: 'open' | 'resolved';
  createdAt: number;
  resolvedBy?: string;
  replies?: AnnotationReplyData[];
}

export interface WorkspaceTask {
  taskId?: string;
  sessionId: string;
  createdBy: string;
  displayName: string;
  title: string;
  description?: string;
  status: string;
  assignee?: string;
  assigneeDisplayName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PresenceState {
  users: PresenceUser[];
  typingUsers: Set<string>;
  fileLocks: Map<string, FileLock>;
  peerMessages: PeerChatMessage[];
  buildAttribution: { userId: string; timestamp: number } | null;
}

export interface VisualEditEvent {
  id: string;
  mode: 'tweaks' | 'edit-text' | 'knobs';
  selector: string;
  draft: string;
  createdAt: number;
}

export function usePresence() {
  const [users, setUsers] = useState<PresenceUser[]>([]);
  const [typingUserIds, setTypingUserIds] = useState<Set<string>>(new Set());
  const [fileLocks, setFileLocks] = useState<Map<string, FileLock>>(new Map());
  const [peerMessages, setPeerMessages] = useState<PeerChatMessage[]>([]);
  const [buildAttribution, setBuildAttribution] = useState<{ userId: string; timestamp: number } | null>(null);
  const [selfParticipantId, setSelfParticipantId] = useState<string | null>(null);
  const [remoteDrawStrokes, setRemoteDrawStrokes] = useState<DrawStroke[]>([]);
  const [remoteDrawUndoCount, setRemoteDrawUndoCount] = useState(0);
  const [remoteDrawClearCount, setRemoteDrawClearCount] = useState(0);
  const [visualEditEvents, setVisualEditEvents] = useState<VisualEditEvent[]>([]);

  // Typing auto-clear timers (clear typing-start after 5s without refresh)
  const typingTimers = useRef<Map<string, NodeJS.Timeout>>(new Map());

  const handlePresenceSync = useCallback((data: { users: PresenceUser[]; selfParticipantId?: string }) => {
    setSelfParticipantId(data.selfParticipantId || null);
    setUsers((data.users || []).map((user) => {
      const participantId = user.participantId || user.userId;
      return { ...user, participantId, userId: participantId };
    }));
  }, []);

  const handleUserJoined = useCallback((data: PresenceUser) => {
    const participantId = data.participantId || data.userId;
    setUsers((prev) => {
      const filtered = prev.filter((u) => u.userId !== participantId);
      return [...filtered, { ...data, participantId, userId: participantId, cursor: data.cursor ?? null }];
    });
  }, []);

  const handleUserLeft = useCallback((data: { userId?: string; participantId?: string }) => {
    const participantId = data.participantId || data.userId;
    setUsers((prev) => prev.filter((u) => u.userId !== participantId));
    setTypingUserIds((prev) => {
      const next = new Set(prev);
      if (participantId) next.delete(participantId);
      return next;
    });
    // Clear any file locks held by this user
    setFileLocks((prev) => {
      const next = new Map(prev);
      for (const [file, lock] of next) {
        if (lock.userId === data.userId) next.delete(file);
      }
      return next;
    });
  }, []);

  const handleTypingStart = useCallback((data: { userId?: string; participantId?: string }) => {
    const participantId = data.participantId || data.userId;
    if (!participantId) return;
    setTypingUserIds((prev) => new Set(prev).add(participantId));
    // Auto-clear after 5s if no refresh
    const existing = typingTimers.current.get(participantId);
    if (existing) clearTimeout(existing);
    typingTimers.current.set(
      participantId,
      setTimeout(() => {
        setTypingUserIds((prev) => {
          const next = new Set(prev);
          next.delete(participantId);
          return next;
        });
        typingTimers.current.delete(participantId);
      }, 5000),
    );
  }, []);

  const handleTypingStop = useCallback((data: { userId?: string; participantId?: string }) => {
    const participantId = data.participantId || data.userId;
    setTypingUserIds((prev) => {
      const next = new Set(prev);
      if (participantId) next.delete(participantId);
      return next;
    });
    const timer = participantId ? typingTimers.current.get(participantId) : null;
    if (timer) {
      clearTimeout(timer);
      typingTimers.current.delete(participantId!);
    }
  }, []);

  const handleCursorUpdate = useCallback((data: { userId?: string; participantId?: string; x: number; y: number; view: string; file?: string }) => {
    const participantId = data.participantId || data.userId;
    setUsers((prev) =>
      prev.map((u) =>
        u.userId === participantId
          ? { ...u, cursor: { x: data.x, y: data.y, view: data.view, file: data.file } }
          : u,
      ),
    );
  }, []);

  const handlePeerMessage = useCallback((data: PeerChatMessage) => {
    setPeerMessages((prev) => [...prev, data]);
  }, []);

  const handleBuildAttribution = useCallback((data: { userId: string; timestamp: number }) => {
    setBuildAttribution(data);
  }, []);

  const handleFileLock = useCallback((data: FileLock) => {
    setFileLocks((prev) => new Map(prev).set(data.file, data));
  }, []);

  const handleFileUnlock = useCallback((data: { userId: string }) => {
    setFileLocks((prev) => {
      const next = new Map(prev);
      for (const [file, lock] of next) {
        if (lock.userId === data.userId) next.delete(file);
      }
      return next;
    });
  }, []);

  // ── Annotations ──────────────────────────────────────────────
  const [annotations, setAnnotations] = useState<Annotation[]>([]);

  const handleAnnotationCreated = useCallback((data: Annotation) => {
    setAnnotations((prev) => [...prev, data]);
  }, []);

  const handleAnnotationReply = useCallback((data: AnnotationReplyData) => {
    setAnnotations((prev) =>
      prev.map((a) => {
        if (a.annotationId && a.annotationId === data.annotationId) {
          return { ...a, replies: [...(a.replies || []), data] };
        }
        // Match by composite key for annotations from WS broadcast (no _id)
        return a;
      }),
    );
  }, []);

  const handleAnnotationResolved = useCallback((data: { annotationId: string; resolvedBy: string }) => {
    setAnnotations((prev) =>
      prev.map((a) =>
        (a.annotationId === data.annotationId)
          ? { ...a, status: 'resolved' as const, resolvedBy: data.resolvedBy }
          : a,
      ),
    );
  }, []);

  // ── Tasks ──────────────────────────────────────────────────────
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);

  const handleTaskCreated = useCallback((data: WorkspaceTask) => {
    setTasks((prev) => [...prev, data]);
  }, []);

  const handleTaskUpdated = useCallback((data: { taskId: string; status: string; updatedBy: string }) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.taskId === data.taskId ? { ...t, status: data.status, updatedAt: Date.now() } : t,
      ),
    );
  }, []);

  const handlePreviewDrawStroke = useCallback((data: { stroke?: DrawStroke }) => {
    const stroke = data.stroke;
    if (!stroke?.id || !Array.isArray(stroke.points)) return;
    setRemoteDrawStrokes((prev) => prev.some((item) => item.id === stroke.id) ? prev : [...prev, stroke]);
  }, []);

  const handlePreviewDrawUndo = useCallback(() => {
    setRemoteDrawStrokes((prev) => prev.slice(0, -1));
    setRemoteDrawUndoCount((prev) => prev + 1);
  }, []);

  const handlePreviewDrawClear = useCallback(() => {
    setRemoteDrawStrokes([]);
    setRemoteDrawClearCount((prev) => prev + 1);
  }, []);

  const handlePreviewVisualEdit = useCallback((data: VisualEditEvent) => {
    if (!data?.id || !data.selector || !data.draft) return;
    setVisualEditEvents((prev) => prev.some((item) => item.id === data.id) ? prev : [...prev, data]);
  }, []);

  useEffect(() => {
    const timers = typingTimers.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  return {
    // State
    users,
    typingUserIds,
    fileLocks,
    peerMessages,
    buildAttribution,
    selfParticipantId,
    remoteDrawStrokes,
    remoteDrawUndoCount,
    remoteDrawClearCount,
    visualEditEvents,
    annotations,
    tasks,
    // Handlers (called by WS message dispatch)
    handlePresenceSync,
    handleUserJoined,
    handleUserLeft,
    handleTypingStart,
    handleTypingStop,
    handleCursorUpdate,
    handlePeerMessage,
    handleBuildAttribution,
    handleFileLock,
    handleFileUnlock,
    handleAnnotationCreated,
    handleAnnotationReply,
    handleAnnotationResolved,
    handleTaskCreated,
    handleTaskUpdated,
    handlePreviewDrawStroke,
    handlePreviewDrawUndo,
    handlePreviewDrawClear,
    handlePreviewVisualEdit,
  };
}
