'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { notifications } from '@mantine/notifications';
import type { Message, FileInfo, ToolExecution, BuildLogEntry, BuildOutcome, QualityNotes, QualityPassState, SteeringItem, PreservedAttempt, AttemptDiff, AttemptAction } from '../types';
import { getWebSocketUrl, getBackendHttpBase, isAnonymousUser, safeUUID, getStoredAnonId } from '../utils';
import { claimFreshWorkspace } from './freshWorkspaceRoute';
import { buildBackendBearerSubprotocol, getBackendAuthToken } from '@/lib/backendAuth';
import type { PreviewError } from './usePreview';
import { wsReconnectPlan } from './wsClosePolicy';
import { handleAttemptDiff, handleAttemptPreserved, handleAttemptRestored } from './wsHandlers/attemptHandlers';
import type { CreditBalance } from './useUserProfile';
import type { WsHandlerContext } from './wsHandlers/types';
import type { AuthModalReason } from '@/components/auth/AuthModal';
import { OutboundQueue } from './outboundQueue';
import { sendSessionRestore } from './sessionRestoreEmit';
import { workspaceSessionCacheKey } from './workspaceSessionCache';
import { dispatchPresenceMessage, type PresenceHandlers } from './wsHandlers/presenceHandlers';
import {
  handleReady,
  handleSessionRestored,
  handleSessionForked,
  handleModelChanged,
} from './wsHandlers/sessionHandlers';
import {
  handleFollowUpBuildStarted,
  handlePhaseStarted,
  handleTaskCreated,
  handleTaskCompleted,
  handleToolExecuting,
  handleToolCompleted,
  handlePlanningOrProgress,
  handleThinking,
  handleHeartbeat,
  handleStopped,
  handleCompletion,
  handleCompleteOrDone,
  handlePreviewReadyEarly,
  handlePreviewContentStarted,
  handleQualityPass,
  handleCompletionSummary,
  handlePreviewReload,
  handlePreviewDegraded,
  handleSteeringQueue,
  handleSteeringRejected,
} from './wsHandlers/buildHandlers';
import {
  handleInteractiveQuestions,
  handleInteractiveQuestion,
  handleAgentQuestion,
  handleAssistantMessage,
  handleChatResponse,
  handleQuestionsComplete,
  handlePlanGenerating,
  handlePlanGenerated,
  handlePlanImported,
  handlePlanUpdated,
  handleTaskConfirmed,
  handleAssistantSummary,
} from './wsHandlers/chatHandlers';
import {
  handleProjectCreated,
  handleFileCreated,
  handleSpecCreated,
  handleChunk,
} from './wsHandlers/fileHandlers';
import {
  handleTokenUsage,
  handleCreditsUpdated,
  handleModelRouting,
  handleModelFallback,
  handleQualityNotes,
  handleCreditsProgress,
  handleNarrationStart,
  handleNarrationDelta,
  handleNarration,
  handleAutoFixStarted,
  handleRepairStarted,
  handleRepairCompleted,
  handlePersistWarning,
  handleSanitized,
  handleAttachmentAssetsReady,
  handleSessionExpiring,
  handlePermissionDenied,
  handleError,
} from './wsHandlers/metadataHandlers';

const BACKEND_CONNECTION_LOST_NOTIFICATION_ID = 'backend-connection-lost';
const PROJECT_SESSION_LOOKUP_TIMEOUT_MS = 3_500;

export interface UseWebSocketParams {
  // Setters for messages and files
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setFiles: React.Dispatch<React.SetStateAction<FileInfo[]>>;
  setProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  setAppName: React.Dispatch<React.SetStateAction<string>>;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
  navigateToWorkspace: (uuid: string) => void;
  // Model state
  setCurrentModel: React.Dispatch<React.SetStateAction<string>>;
  setSelectedModel: React.Dispatch<React.SetStateAction<string>>;
  selectedModelRef: React.MutableRefObject<string>;
  sessionModelRestoredRef: React.MutableRefObject<boolean>;
  // Build state
  setIsGenerating: React.Dispatch<React.SetStateAction<boolean>>;
  setBuildCompleted: React.Dispatch<React.SetStateAction<boolean>>;
  setBuildOutcome: React.Dispatch<React.SetStateAction<BuildOutcome>>;
  setStopCause: React.Dispatch<React.SetStateAction<string | null>>;
  setStopMessage: React.Dispatch<React.SetStateAction<string | null>>;
  setStopActionHref?: React.Dispatch<React.SetStateAction<string | null>>;
  setQualityNotes: React.Dispatch<React.SetStateAction<QualityNotes | null>>;
  setPreviewReadyEarly: React.Dispatch<React.SetStateAction<boolean>>;
  setPreviewContentStarted: React.Dispatch<React.SetStateAction<boolean>>;
  setQualityPass: React.Dispatch<React.SetStateAction<QualityPassState | null>>;
  setPreservedAttempt: React.Dispatch<React.SetStateAction<PreservedAttempt | null>>;
  setAttemptDiff: React.Dispatch<React.SetStateAction<AttemptDiff | null>>;
  attemptActionRef: React.MutableRefObject<AttemptAction>;
  setProgressSteps: React.Dispatch<React.SetStateAction<string[]>>;
  setCurrentProgressStep: React.Dispatch<React.SetStateAction<string>>;
  setTimelineSubtitle: React.Dispatch<React.SetStateAction<string>>;
  setLatestNarration: React.Dispatch<React.SetStateAction<string>>;
  setStreamingNarration: React.Dispatch<React.SetStateAction<string>>;
  setLastConfidence: React.Dispatch<React.SetStateAction<number | null>>;
  setToolExecutions: React.Dispatch<React.SetStateAction<ToolExecution[]>>;
  setCurrentOutput: React.Dispatch<React.SetStateAction<string>>;
  currentResponse: React.MutableRefObject<string>;
  // Plan state
  setPlanMarkdown: React.Dispatch<React.SetStateAction<string | null>>;
  setPlanLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setRevisingPlan: React.Dispatch<React.SetStateAction<boolean>>;
  // Preview state
  setPreviewRefreshKey: React.Dispatch<React.SetStateAction<number>>;
  setPreviewErrors: React.Dispatch<React.SetStateAction<PreviewError[]>>;
  setShowPreviewErrors: React.Dispatch<React.SetStateAction<boolean>>;
  setWsPreviewOverride: React.Dispatch<React.SetStateAction<import('./usePreview').WsPreviewState | null>>;
  // Publish state
  setIsPublished: React.Dispatch<React.SetStateAction<boolean>>;
  // Questions state
  setCanFinishQuestions: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentQuestionNumber: React.Dispatch<React.SetStateAction<number>>;
  // Credit state
  setCreditBalance: React.Dispatch<React.SetStateAction<CreditBalance | null>>;
  setBuildCreditsSpent: React.Dispatch<React.SetStateAction<number>>;
  setCreditBlockedReason: React.Dispatch<React.SetStateAction<string>>;
  setShowCreditBlockedModal: React.Dispatch<React.SetStateAction<boolean>>;
  // Build log
  setBuildLog: React.Dispatch<React.SetStateAction<BuildLogEntry[]>>;
  addLog: (type: 'phase' | 'tool' | 'file' | 'task' | 'info' | 'error' | 'tokens' | 'security-critical' | 'security-warning', text: string, detail?: string, status?: string) => void;
  progressStepsRef: React.MutableRefObject<string[]>;
  timelineSubtitleRef: React.MutableRefObject<string>;
  latestNarrationRef: React.MutableRefObject<string>;
  // TTS — latest chat reply text for speaking
  setLatestChatReply: React.Dispatch<React.SetStateAction<string>>;
  // Session save ref (from useSessionManager)
  saveSessionRef: React.MutableRefObject<(() => Promise<void>) | null>;
  // Session ID (from useSessionManager)
  setCurrentSessionId: React.Dispatch<React.SetStateAction<string>>;
  sessionIdRef: React.MutableRefObject<string>;
  // Build duration
  setLastBuildDurationMs: React.Dispatch<React.SetStateAction<number | null>>;
  // Free turns (anonymous users)
  setShowAuthModal: React.Dispatch<React.SetStateAction<boolean>>;
  setAuthModalReason?: React.Dispatch<React.SetStateAction<AuthModalReason>>;
  // Git history
  refreshCommits: () => Promise<void>;
  // User ID
  userId: string;
  identityReady?: boolean;
  userName?: string;
  userEmail?: string;
  // Steering queue mirror
  setSteeringQueue: React.Dispatch<React.SetStateAction<SteeringItem[]>>;
  // Q-55: Multiplayer presence handlers (optional — no-op when absent)
  presenceHandlers?: PresenceHandlers;
  // Build pane v1: task list handlers (optional — no-op when absent)
  buildTasksHandlers?: {
    handleBuildTaskCreated: (data: unknown) => void;
    handleBuildTaskUpdated: (data: unknown) => void;
    handleBuildTaskListSnapshot: (data: unknown) => void;
  };
  // Build pane v2: narrator chat handlers (optional — no-op when absent)
  narratorHandlers?: {
    handleNarrationStart: () => void;
    handleNarrationDelta: (data: unknown) => void;
    handleNarrationFinal: (data: unknown) => void;
    handleGovernorEvent: (data: unknown) => void;
    reset: () => void;
  };
}

export interface UseWebSocketReturn {
  ws: WebSocket | null;
  connected: boolean;
  /** Session id from the latest authoritative session-restored snapshot. */
  restoredSessionId: string | null;
  reconnectWs: () => void;
  /**
   * Send a JSON message over the WS, with stale-connection detection. Returns
   * false if the send failed; a failed send is never delivered later.
   */
  safeSend: (payload: Record<string, unknown>) => boolean;
  /** For idempotent messages only: send now or queue until the socket reopens. */
  queueSend: (payload: Record<string, unknown>) => 'sent' | 'queued';
  /** Number of consecutive failed reconnect attempts */
  retryCount: number;
  /** True when auto-reconnect has paused after 3 failures — user must click Reconnect */
  autoReconnectPaused: boolean;
}

function getWsClientId(): string {
  if (typeof window === 'undefined') return 'server';
  const key = 'codebase_wsClientId';
  const valid = /^[A-Za-z0-9_-]{8,96}$/;
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing && valid.test(existing)) return existing;
    const raw = globalThis.crypto?.randomUUID?.()
      ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const next = `tab_${raw.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 96);
    window.sessionStorage.setItem(key, next);
    return next;
  } catch {
    return `tab_${Date.now().toString(36)}`;
  }
}

/**
 * Resolve a project route to its build session. Null when the backend has no
 * session for it or the lookup fails; callers fall back to the local cache.
 */
async function lookupProjectSession(
  projectId: string,
  backendAuthToken: string | null,
): Promise<string | null> {
  const controller = new AbortController();
  const lookupTimer = setTimeout(() => controller.abort(), PROJECT_SESSION_LOOKUP_TIMEOUT_MS);
  try {
    const base = getBackendHttpBase();
    const res = await fetch(`${base}/project/${encodeURIComponent(projectId)}/session`, {
      headers: backendAuthToken ? { Authorization: `Bearer ${backendAuthToken}` } : {},
      signal: controller.signal,
    });
    const data = await res.json();
    return data?.success && data.sessionId ? data.sessionId : null;
  } catch (err) {
    // Session lookup failed — fall back without poisoning the project-session
    // cache. A transient backend issue must not pin a real project URL to a
    // throwaway session forever.
    console.warn('[WS] Session lookup failed for project:', (err as Error)?.message);
    return null;
  } finally {
    clearTimeout(lookupTimer);
  }
}

export function useWebSocket(params: UseWebSocketParams): UseWebSocketReturn {
  const {
    setMessages,
    setFiles,
    setProjectId,
    setAppName,
    setActiveTab,
    navigateToWorkspace,
    setCurrentModel,
    setSelectedModel,
    selectedModelRef,
    sessionModelRestoredRef,
    setIsGenerating,
    setBuildCompleted,
    setBuildOutcome,
    setStopCause,
    setStopMessage,
    setStopActionHref,
    setQualityNotes,
    setPreviewReadyEarly,
    setPreviewContentStarted,
    setQualityPass,
    setPreservedAttempt,
    setAttemptDiff,
    attemptActionRef,
    setProgressSteps,
    setCurrentProgressStep,
    setTimelineSubtitle,
    setLatestNarration,
    setStreamingNarration,
    setLastConfidence,
    setToolExecutions,
    setCurrentOutput,
    currentResponse,
    setPlanMarkdown,
    setPlanLoading,
    setRevisingPlan,
    setPreviewRefreshKey,
    setPreviewErrors,
    setShowPreviewErrors,
    setWsPreviewOverride,
    setIsPublished,
    setCanFinishQuestions,
    setCurrentQuestionNumber,
    setCreditBalance,
    setBuildCreditsSpent,
    setCreditBlockedReason,
    setShowCreditBlockedModal,
    setBuildLog,
    addLog,
    progressStepsRef,
    timelineSubtitleRef,
    latestNarrationRef,
    setLatestChatReply,
    saveSessionRef,
    setCurrentSessionId,
    sessionIdRef,
    setLastBuildDurationMs,
    setShowAuthModal,
    setAuthModalReason,
    refreshCommits,
    userId,
    userName,
    userEmail,
    setSteeringQueue,
    presenceHandlers,
    buildTasksHandlers,
    narratorHandlers,
  } = params;

  // Q-55: stable ref so the presence dispatch doesn't re-create the WS effect
  const presenceHandlersRef = useRef<PresenceHandlers | undefined>(presenceHandlers);
  presenceHandlersRef.current = presenceHandlers;

  // Build pane v1: same pattern — stable ref so handler identity doesn't
  // bust the WS effect on every render.
  const buildTasksHandlersRef = useRef(buildTasksHandlers);
  buildTasksHandlersRef.current = buildTasksHandlers;

  // Build pane v2: same stable-ref pattern for the narrator chat.
  const narratorHandlersRef = useRef(narratorHandlers);
  narratorHandlersRef.current = narratorHandlers;

  // The socket intentionally survives workspace-route replacement. Keep
  // canonical project navigation current without rebuilding the connection
  // or letting its original closure navigate back to a stale route.
  const navigateToWorkspaceRef = useRef(navigateToWorkspace);
  navigateToWorkspaceRef.current = navigateToWorkspace;

  const [ws, setWs] = useState<WebSocket | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [restoredSessionId, setRestoredSessionId] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [autoReconnectPaused, setAutoReconnectPaused] = useState(false);
  // `manual` is a user asking to reconnect now. Automatic callers (safeSend,
  // waking the tab) pass false and wait out a server-imposed backoff.
  const reconnectWsRef = useRef<((opts?: { manual?: boolean }) => void) | null>(null);
  // Outbound queue (B-8): buffers idempotent payloads (queueSend) that arrive
  // while the socket is reconnecting and flushes them on the next onopen.
  const outboundQueueRef = useRef<OutboundQueue>(new OutboundQueue());
  // Q-17: Track whether this socket has completed its first handshake. On
  // subsequent opens (a reconnect) we explicitly emit `sessionRestore` so the
  // server replays the canonical session state + in-flight build catch-up.
  // The server-side handler is idempotent, so if URL-param restore has
  // already fired the extra envelope is a harmless no-op.
  const hasHandshakenRef = useRef<boolean>(false);
  // Share/QA ?token= is captured once: session resolution rewrites the URL
  // on the first connect, and every reconnect must present the same token.
  const urlTokenRef = useRef<string | null>(null);
  if (urlTokenRef.current === null && typeof window !== 'undefined') {
    urlTokenRef.current = new URLSearchParams(window.location.search).get('token') || '';
  }
  // Build the handler context from all the refs/setters
  const ctx: WsHandlerContext = {
    setMessages,
    setFiles,
    setProjectId,
    setAppName,
    setActiveTab,
    navigateToWorkspace: (uuid) => navigateToWorkspaceRef.current(uuid),
    setCurrentModel,
    setSelectedModel,
    selectedModelRef,
    sessionModelRestoredRef,
    setIsGenerating,
    setBuildCompleted,
    setBuildOutcome,
    setStopCause,
    setStopMessage,
    setStopActionHref,
    setQualityNotes,
    setPreviewReadyEarly,
    setPreviewContentStarted,
    setQualityPass,
    setPreservedAttempt,
    setAttemptDiff,
    attemptActionRef,
    setProgressSteps,
    setCurrentProgressStep,
    setTimelineSubtitle,
    setLatestNarration,
    setStreamingNarration,
    setLastConfidence,
    setToolExecutions,
    setCurrentOutput,
    currentResponse,
    setPlanMarkdown,
    setPlanLoading,
    setRevisingPlan,
    setPreviewRefreshKey,
    setPreviewErrors,
    setShowPreviewErrors,
    setWsPreviewOverride,
    setIsPublished,
    setCanFinishQuestions,
    setCurrentQuestionNumber,
    setCreditBalance,
    setBuildCreditsSpent,
    setCreditBlockedReason,
    setShowCreditBlockedModal,
    setBuildLog,
    addLog,
    progressStepsRef,
    timelineSubtitleRef,
    latestNarrationRef,
    setLatestChatReply,
    saveSessionRef,
    setCurrentSessionId,
    sessionIdRef,
    setLastBuildDurationMs,
    setShowAuthModal,
    setAuthModalReason,
    refreshCommits,
    userId,
    setSteeringQueue,
  };

  // The socket outlives renders; handlers must see this render's context
  // (userId, addLog, refreshCommits…), not the one captured at connect.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  // Ref tracking the last time we received any WS message from the server.
  // Used by the client-side keepalive to detect silent connection death.
  const lastMessageAtRef = useRef<number>(Date.now());

  // Connect to WebSocket
  useEffect(() => {
    if (params.identityReady === false) {
      setConnected(false);
      setWs(null);
      wsRef.current = null;
      return;
    }
    let retryAttempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let activeWebsocket: WebSocket | null = null;
    let cancelled = false;
    // Set when the server refused this client (4429 / 4403); automatic
    // reconnects hold off until the backoff expires or the user signs in.
    let rateLimitedUntil = 0;
    let identityRefused = false;
    let sessionResolved = false;
    let connectInFlight = false;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
    // The reconnect backoff resets only once a connection has held for a
    // while; a server that accepts and then drops at once must not be
    // retried at the minimum delay forever.
    const STABLE_CONNECTION_MS = 10_000;
    let stableTimer: ReturnType<typeof setTimeout> | null = null;

    const isActiveSocket = (socket: WebSocket) => !cancelled && socket === activeWebsocket;

    /** Client-side keepalive: ping every 25s, declare dead only after sustained silence. */
    const KEEPALIVE_INTERVAL_MS = 25_000;
    const KEEPALIVE_TIMEOUT_MS = 90_000;
    const KEEPALIVE_MAX_MISSED_ACKS = 3;
    let missedHeartbeatAcks = 0;

    const startKeepalive = (socket: WebSocket) => {
      if (keepaliveTimer) clearInterval(keepaliveTimer);
      lastMessageAtRef.current = Date.now();
      missedHeartbeatAcks = 0;
      keepaliveTimer = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) {
          if (keepaliveTimer) clearInterval(keepaliveTimer);
          return;
        }
        // Send application-level heartbeat
        try {
          socket.send(JSON.stringify({ type: 'heartbeat' }));
          missedHeartbeatAcks += 1;
        } catch (err) {
          // send failed — connection is dead, close and let reconnect logic handle it
          console.warn('[WS] Keepalive send failed, closing socket:', (err as Error)?.message);
          if (keepaliveTimer) clearInterval(keepaliveTimer);
          socket.close(4000, 'keepalive-send-failed');
          return;
        }

        // Check if we've heard from the server recently. Browsers respond to
        // protocol-level WS pings below the JavaScript API, so only app frames
        // can refresh this timestamp. Allow several missed acks before closing
        // so long-running builds and brief server stalls do not flap the UI.
        const silenceDuration = Date.now() - lastMessageAtRef.current;
        if (silenceDuration > KEEPALIVE_TIMEOUT_MS && missedHeartbeatAcks >= KEEPALIVE_MAX_MISSED_ACKS) {
          console.warn(`⚠️ WebSocket keepalive: no server message in ${Math.round(silenceDuration / 1000)}s after ${missedHeartbeatAcks} heartbeat(s) — connection presumed dead`);
          if (keepaliveTimer) clearInterval(keepaliveTimer);
          socket.close(4000, 'keepalive-timeout');
        }
      }, KEEPALIVE_INTERVAL_MS);
    };

    // Resolve the correct session ID, then connect
    const init = async (backendAuthToken: string | null) => {
      // URL ?session= / ?sessionId= param takes priority (template forks, shared links).
      // Share links emit ?sessionId=<uuid>; template forks use ?session=<uuid>. Accept both.
      const urlParams = new URLSearchParams(window.location.search);
      const urlSessionId = urlParams.get('sessionId') || urlParams.get('session');

      // Extract workspace project ID from /workspace/[id] path
      const pathParts = window.location.pathname.split('/');
      const workspaceIdx = pathParts.indexOf('workspace');
      const workspaceProjectId = workspaceIdx >= 0 && pathParts.length > workspaceIdx + 1
        ? pathParts[workspaceIdx + 1] : null;

      let sessionId: string;
      if (urlSessionId) {
        // Use the session from URL and persist it
        sessionId = urlSessionId;
        localStorage.setItem('codebase_sessionId', sessionId);
        // Clean the URL param so refreshes use localStorage
        window.history.replaceState({}, '', window.location.pathname);
      } else if (workspaceProjectId) {
        // /workspace/[id] — resolve project ID to session ID
        const cachedKey = workspaceSessionCacheKey(workspaceProjectId);
        const cachedSessionId = localStorage.getItem(cachedKey);

        // A server-minted workspace has no project yet: the lookup can only 404.
        const resolved = claimFreshWorkspace(workspaceProjectId)
          ? null
          : await lookupProjectSession(workspaceProjectId, backendAuthToken);

        if (cancelled) return;
        if (resolved) {
          sessionId = resolved;
          localStorage.setItem(cachedKey, sessionId);
        } else if (cachedSessionId) {
          sessionId = cachedSessionId;
        } else {
          // Unknown project (fresh UUID from redirect, or lookup failed):
          // mint a brand-new session scoped to this UUID so the user sees a
          // fresh chat instead of the previously-active global session. Do not
          // cache it under the project key until the backend confirms the map.
          sessionId = safeUUID();
        }
        localStorage.setItem('codebase_sessionId', sessionId);
      } else {
        // Reuse sessionId from localStorage to survive browser refreshes
        sessionId = localStorage.getItem('codebase_sessionId') || safeUUID();
        localStorage.setItem('codebase_sessionId', sessionId);
      }

      if (cancelled) return;
      setCurrentSessionId(sessionId);
      sessionIdRef.current = sessionId;
      sessionResolved = true;
    };

    let wssFailed = false;

    const connect = async () => {
      if (cancelled || connectInFlight) return;
      connectInFlight = true;
      let websocket: WebSocket;
      let connectedSessionId: string;
      try {
        let baseUrl = await getWebSocketUrl();
        if (cancelled) return;

        // Only fall back to ws:// on non-HTTPS pages (mixed content blocks ws:// on HTTPS)
        if (wssFailed && baseUrl.startsWith('wss://') && typeof window !== 'undefined' && window.location.protocol !== 'https:') {
          baseUrl = baseUrl.replace(/^wss:\/\//, 'ws://');
          console.warn('WSS failed, falling back to ws://', baseUrl);
        }

        const separator = baseUrl.includes('?') ? '&' : '?';
        const urlToken = urlTokenRef.current || '';
        const tokenParam = urlToken ? `&token=${encodeURIComponent(urlToken)}&shareToken=${encodeURIComponent(urlToken)}` : '';
        const backendAuthToken = isAnonymousUser(userId) ? null : await getBackendAuthToken();
        if (cancelled) return;
        const bearerProtocol = buildBackendBearerSubprotocol(backendAuthToken);
        if (!bearerProtocol && !isAnonymousUser(userId)) {
          // A delayed token must not turn a signed-in user's build into an anonymous project.
          setConnected(false);
          retryAttempts += 1;
          setRetryCount(retryAttempts);
          if (retryAttempts === 3) {
            setAutoReconnectPaused(true);
            notifications.show({
              id: BACKEND_CONNECTION_LOST_NOTIFICATION_ID,
              title: 'Connecting your account',
              message: 'Unable to verify your build session yet. Reconnect to retry.',
              color: 'yellow',
              autoClose: false,
            });
          }
          retryTimer = setTimeout(connect, Math.min(1000 * Math.pow(2, retryAttempts), 30000));
          return;
        }
        if (!sessionResolved) await init(backendAuthToken);
        if (cancelled) return;
        const wsUserId = userId;
        const wsClientId = getWsClientId();
        const displayName = !isAnonymousUser(userId)
          ? (userName || userEmail?.split('@')[0] || '')
          : '';
        const displayNameParam = displayName ? `&displayName=${encodeURIComponent(displayName)}` : '';
        // After sign-in the browser still holds the anonymous id it built
        // with; presenting it lets the server hand that project over (B2).
        const storedAnonId = !isAnonymousUser(userId) ? getStoredAnonId() : null;
        const claimParam = storedAnonId ? `&claimAnon=${encodeURIComponent(storedAnonId)}` : '';
        connectedSessionId = sessionIdRef.current;
        const url = `${baseUrl}${separator}session=${connectedSessionId}&userId=${encodeURIComponent(wsUserId)}&clientId=${encodeURIComponent(wsClientId)}${displayNameParam}${claimParam}${tokenParam}`;
        websocket = bearerProtocol
          ? new WebSocket(url, bearerProtocol)
          : new WebSocket(url);
      } finally {
        connectInFlight = false;
      }
      setRestoredSessionId(null);
      activeWebsocket = websocket;

      websocket.onopen = () => {
        if (!isActiveSocket(websocket)) {
          try { websocket.close(1000, 'stale connection'); } catch { /* socket already closed */ }
          return;
        }
        setConnected(true);
        wsRef.current = websocket;
        setWs(websocket);
        notifications.hide(BACKEND_CONNECTION_LOST_NOTIFICATION_ID);
        // Notify user on reconnect (not first connection)
        if (retryAttempts > 0) {
          notifications.show({ message: 'Reconnected to build server', color: 'green', autoClose: 3000 });
        }
        setRetryCount(0);
        setAutoReconnectPaused(false);
        if (stableTimer) clearTimeout(stableTimer);
        stableTimer = setTimeout(() => {
          if (isActiveSocket(websocket) && websocket.readyState === WebSocket.OPEN) retryAttempts = 0;
        }, STABLE_CONNECTION_MS);
        startKeepalive(websocket);
        // Flush any messages that were enqueued while the socket was
        // reconnecting. Guards against dropped sends on the
        // anonymous → authenticated userId flip (B-8).
        const flushed = outboundQueueRef.current.flush(websocket, connectedSessionId);
        if (flushed > 0) {
          console.warn(`[ws] flushed ${flushed} queued message(s) after reconnect`);
        }
        // Q-17: On reconnects (not first handshake), explicitly request a
        // fresh session snapshot. Server replays session-restored + build
        // catch-up events so an in-flight build doesn't look idle on the UI.
        if (hasHandshakenRef.current && connectedSessionId) {
          try {
            sendSessionRestore(websocket, connectedSessionId);
          } catch (err) {
            // Socket raced closed before restore could send; next reconnect retries
            console.warn('[WS] Session restore send failed:', (err as Error)?.message);
          }
        }
        hasHandshakenRef.current = true;
      };

      websocket.onmessage = (event) => {
        if (!isActiveSocket(websocket)) return;
        const ctx = ctxRef.current;
        // Track last message timestamp for keepalive detection
        lastMessageAtRef.current = Date.now();
        missedHeartbeatAcks = 0;

        try {
          const data = JSON.parse(event.data);


          // Q-55: dispatch multiplayer presence messages before the main switch.
          // presenceHandlers is injected via options so the hook stays decoupled.
          if (presenceHandlersRef.current && dispatchPresenceMessage(data.type, data, presenceHandlersRef.current)) {
            // Handled by presence layer — skip main switch
          } else switch (data.type) {
            case 'ready':
              handleReady(data, ctx, websocket);
              break;

            case 'session-restored':
              handleSessionRestored(data, ctx);
              setRestoredSessionId(
                typeof data.sessionId === 'string' && data.sessionId
                  ? data.sessionId
                  : connectedSessionId || null,
              );
              break;

            case 'model-changed':
              handleModelChanged(data, ctx);
              break;

            case 'session-forked':
              handleSessionForked(data, ctx);
              break;

            case 'interactive-questions':
              handleInteractiveQuestions(data, ctx);
              break;

            case 'interactive-question':
              handleInteractiveQuestion(data, ctx);
              break;

            case 'agent-question':
              handleAgentQuestion(data, ctx);
              break;

            case 'assistant-message':
              handleAssistantMessage(data, ctx);
              break;

            case 'chat-response':
              handleChatResponse(data, ctx);
              break;

            case 'follow-up-build-started':
              handleFollowUpBuildStarted(data, ctx);
              break;

            case 'steering-queue':
              handleSteeringQueue(data, ctx);
              break;

            case 'steering-rejected':
              handleSteeringRejected(data, ctx);
              break;

            case 'questions-complete':
              handleQuestionsComplete(data, ctx);
              break;

            case 'plan-generating':
              handlePlanGenerating(data, ctx);
              break;

            case 'plan-generated':
              handlePlanGenerated(data, ctx);
              break;

            case 'plan-imported':
              handlePlanImported(data, ctx);
              break;

            case 'plan-updated':
              handlePlanUpdated(data, ctx);
              break;

            case 'task-confirmed':
              handleTaskConfirmed(data, ctx);
              break;

            case 'assistant-summary':
              handleAssistantSummary(data, ctx);
              break;

            case 'chat-history-compacting':
              notifications.show({
                id: 'chat-compacting',
                loading: true,
                title: 'Compacting chat history',
                message: `Summarizing ${data.turns ?? 'older'} earlier turns so I don’t lose context…`,
                autoClose: false,
                withCloseButton: false,
              });
              break;

            case 'chat-history-compacted':
              notifications.update({
                id: 'chat-compacting',
                loading: false,
                color: data.success ? 'teal' : 'yellow',
                title: data.success ? 'Chat history compacted' : 'Compaction skipped',
                message: data.success
                  ? `Folded ${data.turns ?? ''} older turn(s) into a summary — recent context preserved.`
                  : 'Could not compact this time — carrying on.',
                autoClose: 3500,
                withCloseButton: true,
              });
              break;

            case 'project-created':
              handleProjectCreated(data, ctx);
              // This socket created the project for its own session, so it
              // already holds that session's state. A new session has nothing
              // to restore and the route handoff keeps this socket, so no
              // session-restored will come; without this the finished build
              // lands on "Restoring your workspace" (incident 2026-09-27).
              if (connectedSessionId) setRestoredSessionId(connectedSessionId);
              break;

            case 'chunk':
              handleChunk(data, ctx);
              break;

            case 'phase-started':
              handlePhaseStarted(data, ctx);
              break;

            case 'task-created':
              handleTaskCreated(data, ctx);
              break;

            case 'task-completed':
              handleTaskCompleted(data, ctx);
              break;

            // Build pane v1: per-build task list (separate from the
            // multiplayer task-* events above). The frontier's
            // task_create / task_update / task_list tools push these
            // through the WS so the build pane can render the live
            // checklist.
            case 'build-task-created':
              ctx.setIsGenerating(true);
              ctx.setBuildCompleted(false);
              buildTasksHandlersRef.current?.handleBuildTaskCreated(data);
              break;

            case 'build-task-updated':
              ctx.setIsGenerating(true);
              ctx.setBuildCompleted(false);
              buildTasksHandlersRef.current?.handleBuildTaskUpdated(data);
              break;

            case 'build-task-list-snapshot':
              ctx.setIsGenerating(true);
              ctx.setBuildCompleted(false);
              buildTasksHandlersRef.current?.handleBuildTaskListSnapshot(data);
              // Treat an empty snapshot as a build-start signal — the
              // backend's resetTasks() fires this every build. Clear the
              // narrator chat alongside so each build starts fresh.
              if (Array.isArray(data?.tasks) && data.tasks.length === 0) {
                narratorHandlersRef.current?.reset();
              }
              break;

            case 'build-governor':
              // Upper-harness chrome — surfaces nudge/stop events as
              // a system-style bubble in the narrator chat.
              narratorHandlersRef.current?.handleGovernorEvent(data);
              break;

            case 'spec-created':
              handleSpecCreated(data, ctx);
              break;

            case 'file-created':
              handleFileCreated(data, ctx);
              break;

            case 'tool-executing':
              handleToolExecuting(data, ctx);
              break;

            case 'planning':
            case 'progress':
              handlePlanningOrProgress(data, ctx);
              break;

            case 'thinking':
              handleThinking(data, ctx);
              break;

            case 'heartbeat':
              handleHeartbeat(data, ctx);
              break;

            case 'heartbeat-ack':
              break;

            case 'stopped':
              handleStopped(data, ctx);
              break;

            case 'tool-completed':
              handleToolCompleted(data, ctx);
              break;

            case 'completion':
              handleCompletion(data, ctx);
              break;

            case 'files-snapshot':
              // Backend emits this right after scaffold clone so the
              // file tab populates immediately instead of waiting for
              // build completion. Same payload shape as completion.files
              // (Array<{name,path,fullPath?,size?}>), so we map through
              // the same setFiles call.
              if (Array.isArray(data?.files)) {
                ctx.setFiles(
                  data.files.map((f: Record<string, string | number>) => ({
                    name: String(f.name || ''),
                    path: String(f.path || ''),
                    type: 'file' as const,
                    fullPath: f.fullPath ? String(f.fullPath) : undefined,
                    size: typeof f.size === 'number' ? f.size : undefined,
                  })),
                );
              }
              break;

            case 'narration-start':
              handleNarrationStart(data, ctx);
              narratorHandlersRef.current?.handleNarrationStart();
              break;

            case 'narration-delta':
              handleNarrationDelta(data, ctx);
              narratorHandlersRef.current?.handleNarrationDelta(data);
              break;

            case 'narration':
              handleNarration(data, ctx);
              narratorHandlersRef.current?.handleNarrationFinal(data);
              break;

            case 'token-usage':
              handleTokenUsage(data, ctx);
              break;

            case 'credits-updated':
              handleCreditsUpdated(data, ctx);
              break;

            case 'quality-notes':
              handleQualityNotes(data, ctx);
              break;

            case 'preview-ready-early':
              handlePreviewReadyEarly(data, ctx);
              break;

            case 'preview-content-started':
              handlePreviewContentStarted(data, ctx);
              break;

            case 'quality-pass':
              handleQualityPass(data, ctx);
              break;

            case 'completion-summary':
              handleCompletionSummary(data, ctx);
              break;

            case 'preview-reload':
              handlePreviewReload(data, ctx);
              break;

            case 'preview-degraded':
              handlePreviewDegraded(data, ctx);
              break;

            case 'attempt-preserved':
              handleAttemptPreserved(data, ctx);
              break;

            case 'attempt-diff':
              handleAttemptDiff(data, ctx);
              break;

            case 'attempt-restored':
              handleAttemptRestored(data, ctx);
              break;

            case 'model-routing':
              handleModelRouting(data, ctx);
              break;

            case 'model-fallback':
              handleModelFallback(data, ctx);
              break;

            case 'credits-progress':
              handleCreditsProgress(data, ctx);
              break;

            case 'auto-fix-started':
              handleAutoFixStarted(data, ctx);
              break;

            case 'repair-started':
              handleRepairStarted(data, ctx);
              break;

            case 'repair-completed':
              handleRepairCompleted(data, ctx);
              break;

            case 'persist-warning':
              handlePersistWarning(data, ctx);
              break;

            case 'session-expiring':
              handleSessionExpiring(data, ctx, websocket);
              break;

            case 'sanitized':
              handleSanitized(data, ctx);
              break;

            case 'attachment-assets-ready':
              handleAttachmentAssetsReady(data, ctx);
              break;

            case 'permission-denied':
              handlePermissionDenied(data, ctx);
              break;

            case 'security-critical':
              ctx.addLog('security-critical', `SECURITY: ${data.message}`, `${data.file}:${data.line} [${data.rule}]`);
              break;

            case 'security-warning':
              ctx.addLog('security-warning', `SECURITY: ${data.message}`, `${data.file}:${data.line} [${data.rule}]`);
              break;

            case 'error':
              handleError(data, ctx);
              break;

            case 'complete':
            case 'done':
              handleCompleteOrDone(data, ctx);
              break;
          }
        } catch (error) {
          console.error('Error parsing WebSocket message:', error);
        }
      };

      websocket.onerror = (error) => {
        if (!isActiveSocket(websocket)) return;
        // The error is often an Event without fields; log what we can
        // Downgraded to warn — the hook retries automatically with backoff
        console.warn('⚠️ WebSocket connection error (backend may not be running)', {
          type: (error as Event)?.type,
          message: error instanceof Error ? error.message : 'Unknown error',
        });
        // If wss:// failed on the first attempt, flag for ws:// fallback
        if (!wssFailed && retryAttempts === 0) {
          const currentUrl = websocket.url;
          if (currentUrl.startsWith('wss://')) {
            wssFailed = true;
          }
        }
        setConnected(false);
      };

      websocket.onclose = (evt) => {
        const expectedSupersededClose = evt.code === 1000
          && /replaced by newer connection|stale connection|effect cleanup/i.test(evt.reason || '');
        if (!isActiveSocket(websocket) || expectedSupersededClose) {
          return;
        }
        console.warn('WebSocket disconnected', {
          code: evt.code,
          reason: evt.reason,
          wasClean: evt.wasClean,
        });
        setConnected(false);
        wsRef.current = null;
        if (stableTimer) clearTimeout(stableTimer);
        const plan = wsReconnectPlan(evt.code, retryAttempts + 1);
        if (plan.action === 'stop') {
          // The anonymous identity was refused. Retrying cannot fix that and
          // only adds load; signing in can, and a new identity re-runs this
          // effect with a fresh connection.
          identityRefused = true;
          setAutoReconnectPaused(true);
          params.setAuthModalReason?.('generic');
          params.setShowAuthModal(true);
          return;
        }
        // Always keep retrying with exponential backoff (max 30s) — desktop
        // clients survive long backend restarts and flaky networks, so a
        // hard cap stranded the app in "Disconnected" until the user
        // clicked Reconnect. After 3 attempts we still surface the
        // "Reconnect" affordance via autoReconnectPaused so users can skip
        // the backoff, but the loop continues unconditionally underneath.
        if (!cancelled) {
          retryAttempts += 1;
          setRetryCount(retryAttempts);
          if (retryAttempts === 3) {
            setAutoReconnectPaused(true);
            notifications.show({
              id: BACKEND_CONNECTION_LOST_NOTIFICATION_ID,
              title: 'Connection lost',
              message: 'Still trying to reach the build server. Click "Reconnect" to retry now.',
              color: 'red',
              autoClose: false,
            });
          }
          // Exponential backoff with a cap, plus up to 500ms of jitter so
          // a population of clients that all dropped at the same moment
          // (e.g. backend restart) do not retry in lockstep and hammer the
          // server the instant it comes back up.
          // Too many connections from this address (4429) backs off from 5s
          // to 60s instead, so a crowded network is not hammered further.
          const delay = plan.delayMs + Math.floor(Math.random() * 500);
          rateLimitedUntil = plan.rateLimited ? Date.now() + delay : 0;

          retryTimer = setTimeout(connect, delay);
        }
      };
    };

    connect();

    // Expose a reconnect function for handleNewSession to force a fresh WS connection
    reconnectWsRef.current = ({ manual = true }: { manual?: boolean } = {}) => {
      if (!manual && (identityRefused || Date.now() < rateLimitedUntil)) return;
      identityRefused = false;
      rateLimitedUntil = 0;
      if (retryTimer) clearTimeout(retryTimer);
      if (manual) {
        // A user asking to reconnect skips the backoff. Automatic triggers
        // (a failed send, waking the tab) keep it, or a flapping server is
        // retried at the minimum delay forever.
        retryAttempts = 0;
        setRetryCount(0);
        setAutoReconnectPaused(false);
      }
      if (activeWebsocket && activeWebsocket.readyState <= WebSocket.OPEN) {
        // Close triggers onclose handler which calls connect() with new sessionIdRef
        activeWebsocket.close();
      } else {
        // No active connection to close — connect directly
        connect();
      }
    };

    // Wake the retry loop early when the OS reports the network is back, or
    // when the tab returns to the foreground after a sleep. Without these
    // listeners a desktop client that suspended for an hour would keep
    // sleeping at its 30s backoff cap, taking up to 30s to detect that the
    // server is reachable again.
    const wakeAndReconnect = () => {
      if (cancelled) return;
      if (activeWebsocket && activeWebsocket.readyState === WebSocket.OPEN) return;
      reconnectWsRef.current?.({ manual: false });
    };
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        wakeAndReconnect();
      }
    };
    window.addEventListener('online', wakeAndReconnect);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (keepaliveTimer) clearInterval(keepaliveTimer);
      if (stableTimer) clearTimeout(stableTimer);
      window.removeEventListener('online', wakeAndReconnect);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      // Close the socket on cleanup — including CONNECTING state. If we
      // skip CONNECTING the handshake completes after cleanup ran, leaving
      // an orphaned socket alongside the new one and every WS event the
      // server broadcasts arrives twice in this tab.
      if (activeWebsocket
          && (activeWebsocket.readyState === WebSocket.OPEN
              || activeWebsocket.readyState === WebSocket.CONNECTING)) {
        try { activeWebsocket.close(1000, 'effect cleanup'); } catch { /* socket already gone */ }
      }
    };
  }, [userId, userName, userEmail, params.identityReady]); // eslint-disable-line react-hooks/exhaustive-deps -- reconnect when identity changes

  const reconnectWs = () => {
    reconnectWsRef.current?.();
  };

  // safeSend: check readyState before sending, auto-reconnect if stale.
  // A false return means the payload is gone: callers (build, stop, plan
  // approval) surface the failure and the user retries, so replaying it on
  // reconnect would duplicate a paid build or deliver a stale stop.
  const safeSend = useCallback((payload: Record<string, unknown>): boolean => {
    const sent = outboundQueueRef.current.trySend(wsRef.current, JSON.stringify(payload));
    if (!sent) {
      console.warn('⚠️ safeSend: WebSocket not open, send dropped + triggering reconnect');
      setConnected(false);
      reconnectWsRef.current?.({ manual: false });
    }
    return sent;
  }, []);

  // queueSend: idempotent broadcasts (comments, dismissals) that are still
  // meaningful after a reconnect are buffered and flushed on the next onopen.
  const queueSend = useCallback((payload: Record<string, unknown>): 'sent' | 'queued' => {
    const result = outboundQueueRef.current.enqueueOrSend(wsRef.current, JSON.stringify(payload), sessionIdRef.current);
    if (result === 'queued') {
      setConnected(false);
      reconnectWsRef.current?.({ manual: false });
    }
    return result;
  }, [sessionIdRef]);

  return {
    ws,
    connected,
    restoredSessionId,
    reconnectWs,
    safeSend,
    queueSend,
    retryCount,
    autoReconnectPaused,
  };
}
