'use client';

import { authedBackendFetch } from '@/lib/backendAuth';
import { useState, useRef, useEffect, useCallback } from 'react';
import { notifications } from '@mantine/notifications';
import { notifyError } from '@/lib/debug/notifyError';
import type { Message, FileInfo, SavedSession, LoadedSession, SessionCache } from '../types';
import {
  readSessionCache, writeSessionCache, clearSessionCache,
  getBackendHttpBase, safeUUID,
} from '../utils';
import { trpc } from '@/lib/trpc';
import type { PreviewError } from './usePreview';
import type { GitCommit } from './useGitHistory';
import { confirmSwitchAwayFromBuild, planSessionLoad } from './sessionLoadPlan';

export interface UseSessionManagerParams {
  userId: string;
  ws: WebSocket | null;
  connected: boolean;
  isGenerating: boolean;
  // State values for cache writing
  messages: Message[];
  files: FileInfo[];
  appName: string;
  planMarkdown: string | null;
  buildCompleted: boolean;
  activeTab: string;
  projectId: string | null;
  devServerUrl: string | null;
  buildLog: import('../types').BuildLogEntry[];
  toolExecutions: import('../types').ToolExecution[];
  // For session save
  selectedModel: string;
  currentModel: string;
  // Shared state/refs from page level (shared with useWebSocket)
  currentSessionId: string;
  setCurrentSessionId: React.Dispatch<React.SetStateAction<string>>;
  sessionIdRef: React.MutableRefObject<string>;
  saveSessionRef: React.MutableRefObject<(() => Promise<void>) | null>;
  savedSessions: SavedSession[];
  setSavedSessions: React.Dispatch<React.SetStateAction<SavedSession[]>>;
  // Callbacks
  reconnectWs: () => void;
  navigateToWorkspace: (uuid: string) => void;
  // Setters that handleNewSession and handleLoadSession call
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setFiles: React.Dispatch<React.SetStateAction<FileInfo[]>>;
  setDevServerUrl: React.Dispatch<React.SetStateAction<string | null>>;
  setBuildCompleted: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPublished: React.Dispatch<React.SetStateAction<boolean>>;
  setProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  setCurrentOutput: React.Dispatch<React.SetStateAction<string>>;
  setToolExecutions: React.Dispatch<React.SetStateAction<import('../types').ToolExecution[]>>;
  setProgressSteps: React.Dispatch<React.SetStateAction<string[]>>;
  setBuildLog: React.Dispatch<React.SetStateAction<import('../types').BuildLogEntry[]>>;
  setPreviewErrors: React.Dispatch<React.SetStateAction<PreviewError[]>>;
  setShowPreviewErrors: React.Dispatch<React.SetStateAction<boolean>>;
  setTimelineSubtitle: React.Dispatch<React.SetStateAction<string>>;
  setLatestNarration: React.Dispatch<React.SetStateAction<string>>;
  setLastConfidence: React.Dispatch<React.SetStateAction<number | null>>;
  setCurrentProgressStep: React.Dispatch<React.SetStateAction<string>>;
  setPlanMarkdown: React.Dispatch<React.SetStateAction<string | null>>;
  setPlanLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setRevisingPlan: React.Dispatch<React.SetStateAction<boolean>>;
  setAppName: React.Dispatch<React.SetStateAction<string>>;
  setIsGenerating: React.Dispatch<React.SetStateAction<boolean>>;
  setCanFinishQuestions: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentQuestionNumber: React.Dispatch<React.SetStateAction<number>>;
  setOpenSecondaryTabs: React.Dispatch<React.SetStateAction<string[]>>;
  setGitCommits: React.Dispatch<React.SetStateAction<GitCommit[]>>;
  setGitExpandedCommit: React.Dispatch<React.SetStateAction<string | null>>;
  setGitDiffContent: React.Dispatch<React.SetStateAction<string>>;
  setSelectedModel: React.Dispatch<React.SetStateAction<string>>;
  setCurrentModel: React.Dispatch<React.SetStateAction<string>>;
  sessionModelRestoredRef: React.MutableRefObject<boolean>;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;
}

export interface UseSessionManagerReturn {
  isSavingSession: boolean;
  deleteTarget: { sessionId: string; name: string } | null;
  setDeleteTarget: React.Dispatch<React.SetStateAction<{ sessionId: string; name: string } | null>>;
  loadSessions: () => Promise<void>;
  handleSaveSession: () => Promise<void>;
  handleNewSession: () => Promise<void>;
  handleLoadSession: (sessionIdToLoad: string) => Promise<void>;
  handleDeleteSession: (sessionIdToDelete: string) => Promise<void>;
}

export function useSessionManager(params: UseSessionManagerParams): UseSessionManagerReturn {
  const {
    userId,
    ws,
    connected,
    isGenerating,
    messages,
    files,
    appName,
    planMarkdown,
    buildCompleted,
    activeTab,
    projectId,
    devServerUrl,
    buildLog,
    toolExecutions,
    selectedModel,
    currentModel,
    currentSessionId,
    setCurrentSessionId,
    sessionIdRef,
    saveSessionRef,
    setSavedSessions,
    reconnectWs,
    navigateToWorkspace,
    setMessages,
    setFiles,
    setDevServerUrl,
    setBuildCompleted,
    setIsPublished,
    setProjectId,
    setCurrentOutput,
    setToolExecutions,
    setProgressSteps,
    setBuildLog,
    setPreviewErrors,
    setShowPreviewErrors,
    setTimelineSubtitle,
    setLatestNarration,
    setLastConfidence,
    setCurrentProgressStep,
    setPlanMarkdown,
    setPlanLoading,
    setRevisingPlan,
    setAppName,
    setIsGenerating,
    setCanFinishQuestions,
    setCurrentQuestionNumber,
    setOpenSecondaryTabs,
    setGitCommits,
    setGitExpandedCommit,
    setGitDiffContent,
    setSelectedModel,
    setCurrentModel,
    sessionModelRestoredRef,
    setActiveTab,
  } = params;

  // ─── State ─────────────────────────────────────────────────────────
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ sessionId: string; name: string } | null>(null);

  // ─── Refs ──────────────────────────────────────────────────────────
  const cacheTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cacheHydratedRef = useRef(false);
  // Tracks the session id that cacheHydratedRef is actually satisfying so
  // a switch A → B forces a rehydrate from B's cache (B-9 regression).
  const hydratedSessionRef = useRef<string>('');
  const latestCacheRef = useRef<SessionCache | null>(null);

  // Keep a ref for ws so callbacks always see the latest value
  const wsRef = useRef<WebSocket | null>(ws);
  wsRef.current = ws;

  // ─── Functions ─────────────────────────────────────────────────────

  // tRPC utils for imperative calls inside callbacks
  const trpcUtils = trpc.useUtils();

  // Load sessions from backend
  const loadSessions = useCallback(async () => {
    try {
      const data = await trpcUtils.sessions.list.fetch();
      setSavedSessions(data.sessions as SavedSession[] || []);
    } catch (error) {
      console.error('Failed to load sessions:', error);
    }
  }, [setSavedSessions, trpcUtils.sessions.list]);

  // Save current session
  const saveSessionMutation = trpc.sessions.save.useMutation({
    onSuccess: () => loadSessions(),
    onError: (error) => {
      console.error('Error saving session:', error);
      notifications.show({ title: 'Error', message: error.message || 'Failed to save session', color: 'red' });
    },
    onSettled: () => setIsSavingSession(false),
  });

  const handleSaveSession = useCallback(async () => {
    if (!connected || messages.length === 0) return;
    if (!userId) return;

    setIsSavingSession(true);
    saveSessionMutation.mutate({
      sessionId: currentSessionId || safeUUID(),
      name: appName || (projectId ? `Project ${projectId}` : `Session ${new Date().toLocaleDateString()}`),
      messages: messages.map(m => ({
        role: m.role as 'user' | 'assistant' | 'system',
        content: m.content,
        timestamp: m.timestamp || new Date().toISOString(),
      })),
      projectId: projectId ?? undefined,
      model: selectedModel || currentModel || undefined,
    });
  }, [connected, messages, currentSessionId, userId, appName, projectId, selectedModel, currentModel, saveSessionMutation]);

  // Keep ref updated so WS handler can auto-save with current state
  saveSessionRef.current = handleSaveSession;

  // Handle new session with confirmation if there are unsaved changes
  const handleNewSession = useCallback(async () => {
    // Warn if a build is in progress, and stop it if the user continues.
    if (!confirmSwitchAwayFromBuild(isGenerating, wsRef.current, (m) => window.confirm(m))) return;

    const hasUnsavedChanges = messages.length > 0;

    if (hasUnsavedChanges) {
      const confirmed = window.confirm(
        'You have unsaved changes. Do you want to save them before starting a new session?\n\n' +
        'Click OK to save and continue, or Cancel to discard and continue.'
      );

      if (confirmed) {
        await handleSaveSession();
      }
    }

    // Clear localStorage cache for old session
    clearSessionCache(currentSessionId);
    cacheHydratedRef.current = false;
    latestCacheRef.current = null;

    // Generate new session ID and navigate to its URL
    const newSessionId = safeUUID();
    navigateToWorkspace(newSessionId);

    // Cleanup old session on backend
    const currentWs = wsRef.current;
    if (currentWs && currentWs.readyState === WebSocket.OPEN) {
      currentWs.send(JSON.stringify({ type: 'cleanup-session' }));
    }
    localStorage.setItem('codebase_sessionId', newSessionId);
    localStorage.removeItem('codebase_projectId');

    // Update session ID and reconnect WebSocket with the new ID
    setCurrentSessionId(newSessionId);
    sessionIdRef.current = newSessionId;
    sessionModelRestoredRef.current = false;
    reconnectWs();

    // Reset session state
    setMessages([]);
    setFiles([]);
    setDevServerUrl(null);
    setBuildCompleted(false);
    setIsPublished(false);
    setProjectId(null);
    setCurrentOutput('');
    setToolExecutions([]);
    setProgressSteps([]); setBuildLog([]); setPreviewErrors([]); setShowPreviewErrors(false); setTimelineSubtitle(''); setLatestNarration(''); setLastConfidence(null);
    setCurrentProgressStep('');
    setPlanMarkdown(null);
    setPlanLoading(false);
    setRevisingPlan(false);
    setAppName('');
    setIsGenerating(false);
    setCanFinishQuestions(false);
    setCurrentQuestionNumber(0);
    setPreviewErrors([]);
    setOpenSecondaryTabs([]);
    setGitCommits([]);
    setGitExpandedCommit(null);
    setGitDiffContent('');
  }, [
    isGenerating, messages.length, handleSaveSession, currentSessionId,
    sessionIdRef, sessionModelRestoredRef, reconnectWs, navigateToWorkspace, setCurrentSessionId,
    setMessages, setFiles, setDevServerUrl,
    setBuildCompleted, setIsPublished, setProjectId, setCurrentOutput,
    setToolExecutions, setProgressSteps, setBuildLog, setPreviewErrors,
    setShowPreviewErrors, setTimelineSubtitle, setLatestNarration,
    setLastConfidence, setCurrentProgressStep, setPlanMarkdown,
    setPlanLoading, setRevisingPlan, setAppName, setIsGenerating,
    setCanFinishQuestions, setCurrentQuestionNumber, setOpenSecondaryTabs,
    setGitCommits, setGitExpandedCommit, setGitDiffContent,
  ]);

  // Load a saved session
  const handleLoadSession = useCallback(async (sessionIdToLoad: string) => {
    const plan = planSessionLoad({ sessionIdToLoad, boundSessionId: sessionIdRef.current });
    // Warn if a build is in progress, and stop it if the user continues.
    if (!confirmSwitchAwayFromBuild(isGenerating && plan.reconnect, wsRef.current, (m) => window.confirm(m))) return;

    try {
      const data = await trpcUtils.sessions.get.fetch({ sessionId: sessionIdToLoad });
      const session = data.session as LoadedSession;

      // Restore messages
      const storedMessages = session.messages.map((m) => ({
        id: `msg-${Date.now()}-${Math.random()}`,
        role: m.role as 'user' | 'assistant',
        content: m.content,
        timestamp: m.timestamp || new Date().toISOString(),
      }));
      setMessages((prev) => (plan.messages === 'replace' || prev.length === 0 ? storedMessages : prev));

      // Restore model if available
      if (session.model) {
        setSelectedModel(session.model);
        setCurrentModel(session.model);
        const currentWs = wsRef.current;
        if (currentWs && currentWs.readyState === WebSocket.OPEN) {
          currentWs.send(JSON.stringify({ type: 'set-model', modelId: session.model }));
        }
      }

      // Restore project if available
      if (session.projectId) {
        setProjectId(session.projectId);

        // Load project files (stays as fetch — file serving isn't a tRPC route)
        const backendBase = getBackendHttpBase();
        try {
          const filesResponse = await authedBackendFetch(`${backendBase}/project/${encodeURIComponent(session.projectId)}/files`);
          if (filesResponse.ok) {
            const filesData = await filesResponse.json() as { files: Array<{ name: string; path: string; fullPath: string; size: number; createdAt: string }> };
            if (filesData.files && filesData.files.length > 0) {
              setFiles(filesData.files.map(f => ({
                name: f.name,
                path: f.path,
                fullPath: f.fullPath || f.path,
                type: 'file' as const,
                size: f.size
              })));
              // A bound session reports its own build state over the socket;
              // scaffold files alone do not mean its build finished.
              if (plan.resetBuildState) setBuildCompleted(true); // Mark as completed so preview can load
            }
          }
        } catch (error) {
          console.error('Error loading project files:', error);
        }

        // Preview state comes from the Convex previewState subscription
        // in usePreview — restoring a session hydrates it automatically.
      }

      // Restore app name from session name
      if (plan.resetBuildState || session.name) setAppName(session.name || '');

      // Restore build log & tool executions from Convex (or clear if none persisted)
      if (plan.resetBuildState) {
        setBuildLog(session.buildLogEntries || []);
        setToolExecutions(session.toolExecutionLog || []);
      }

      // Clear transient build state from the previous session
      if (plan.resetBuildState) {
        setIsGenerating(false);
        setCurrentProgressStep('');
        setProgressSteps([]);
        setPreviewErrors([]);
        setShowPreviewErrors(false);
        setPlanLoading(false);
        setRevisingPlan(false);
        setCanFinishQuestions(false);
        setCurrentQuestionNumber(0);
        setCurrentOutput('');
        setOpenSecondaryTabs([]);
        setGitCommits([]);
      }

      // Switch the WS connection to the loaded session so follow-up messages
      // go to the right project (mirrors what handleNewSession does)
      localStorage.setItem('codebase_sessionId', sessionIdToLoad);
      setCurrentSessionId(sessionIdToLoad);
      sessionIdRef.current = sessionIdToLoad;
      if (plan.reconnect) reconnectWs();

      // Cache loaded session so refresh works instantly
      cacheHydratedRef.current = true;
    } catch (error) {
      // NOT_FOUND means the project's sessionId hasn't been persisted yet
      // (new project, or saved only client-side) — that's a normal state, not
      // a failure to surface. Anything else still goes through notifyError.
      const code = (error as { data?: { code?: string } })?.data?.code;
      if (code === 'NOT_FOUND') return;
      notifyError({
        title: 'Failed to load session',
        message: 'The session could not be loaded. Open the debug panel for details.',
        error,
        source: 'useSessionManager.handleLoadSession',
        context: { sessionId: sessionIdToLoad, userId },
      });
    }
  }, [
    isGenerating, userId, reconnectWs,
    sessionIdRef, setCurrentSessionId, trpcUtils.sessions.get,
    setMessages, setFiles, setSelectedModel, setCurrentModel,
    setProjectId, setBuildCompleted, setAppName, setIsGenerating,
    setCurrentProgressStep, setProgressSteps, setBuildLog,
    setPreviewErrors, setShowPreviewErrors, setPlanLoading,
    setRevisingPlan, setCanFinishQuestions, setCurrentQuestionNumber,
    setToolExecutions, setCurrentOutput, setOpenSecondaryTabs,
    setGitCommits,
  ]);

  const deleteSessionMutation = trpc.sessions.delete.useMutation({
    onError: (error) => {
      console.error('Error deleting session:', error);
      notifications.show({ title: 'Error', message: 'Failed to delete app', color: 'red' });
    },
  });

  const handleDeleteSession = useCallback(async (sessionIdToDelete: string) => {
    try {
      await deleteSessionMutation.mutateAsync({ sessionId: sessionIdToDelete });
      setSavedSessions(prev => prev.filter(s => s.sessionId !== sessionIdToDelete));
      if (sessionIdToDelete === currentSessionId) {
        handleNewSession();
      }
    } catch (err) {
      console.warn('[Session] Delete failed:', (err as Error)?.message);
    }
    setDeleteTarget(null);
  }, [currentSessionId, handleNewSession, setSavedSessions, deleteSessionMutation]);

  // ─── Effects ───────────────────────────────────────────────────────

  // Flush the latest cache on unload. Only an active generation warrants a
  // browser leave warning: completed/restored sessions are already persisted
  // and must not trap normal sidebar navigation.
  useEffect(() => {
    const shouldWarnOnUnload = isGenerating;

    const handleBeforeUnload = (e: BeforeUnloadEvent): void => {
      // Flush pending cache write synchronously before unload
      const sid = sessionIdRef.current;
      const pending = latestCacheRef.current;
      if (sid && pending) {
        writeSessionCache(sid, pending);
      }
      // Skip the "Leave site?" prompt for intentional navigations
      // (OAuth sign-in, etc.) — auth-client sets this flag before redirect.
      if (window.__intentionalNavigation) return;
      if (shouldWarnOnUnload) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    if (messages.length > 0 || isGenerating) {
      window.addEventListener('beforeunload', handleBeforeUnload);
    }

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isGenerating, messages.length, sessionIdRef]);

  // Hydrate from localStorage cache when the session id changes.
  //
  // B-9 regression: tracks the last session id we hydrated so a rapid
  // switch A → B actually rehydrates from B's cache. Previously the
  // cacheHydratedRef stayed true after the first hydrate, leaving B's
  // state polluted with A's restored snapshot. We also capture the
  // target session id into a local and re-check it after the async
  // readSessionCache returns so a second switch C can abort B's setters.
  useEffect(() => {
    if (!currentSessionId) return;
    if (hydratedSessionRef.current === currentSessionId) return;
    const targetSessionId = currentSessionId;
    const cached = readSessionCache(targetSessionId);
    // Bail if a later session switch has already happened.
    if (sessionIdRef.current && sessionIdRef.current !== targetSessionId) {
      return;
    }
    if (cached) {
      if (cached.messages.length > 0) setMessages(cached.messages);
      if (cached.appName) setAppName(cached.appName);
      if (cached.planMarkdown) setPlanMarkdown(cached.planMarkdown);
      if (cached.buildCompleted) setBuildCompleted(true);
      if (cached.files.length > 0) setFiles(cached.files);
      if (cached.activeTab) setActiveTab(cached.activeTab);
      if (cached.projectId) setProjectId(cached.projectId);
      if (cached.devServerUrl) setDevServerUrl(cached.devServerUrl);
      if (cached.buildLogEntries?.length) setBuildLog(cached.buildLogEntries);
      if (cached.toolExecutionLog?.length) setToolExecutions(cached.toolExecutionLog);
    }
    hydratedSessionRef.current = targetSessionId;
    cacheHydratedRef.current = true;
  }, [
    currentSessionId,
    sessionIdRef,
    setMessages, setAppName, setPlanMarkdown, setBuildCompleted,
    setFiles, setActiveTab, setProjectId, setDevServerUrl,
    setBuildLog, setToolExecutions,
  ]);

  // Debounced write to localStorage cache on state changes
  useEffect(() => {
    if (!currentSessionId || !cacheHydratedRef.current) return;

    const cacheData: SessionCache = {
      messages,
      appName,
      planMarkdown,
      buildCompleted,
      // Strip file content to keep cache small
      files: files.map(({ content: _content, ...rest }) => rest) as FileInfo[],
      activeTab,
      projectId,
      devServerUrl,
      // Cap to keep cache small
      buildLogEntries: buildLog.slice(-500),
      toolExecutionLog: toolExecutions.slice(-500),
      timestamp: Date.now(),
    };
    latestCacheRef.current = cacheData;

    if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current);
    cacheTimerRef.current = setTimeout(() => {
      writeSessionCache(currentSessionId, cacheData);
    }, 2000);

    return () => {
      if (cacheTimerRef.current) clearTimeout(cacheTimerRef.current);
    };
  }, [currentSessionId, messages, appName, planMarkdown, buildCompleted, files, activeTab, projectId, devServerUrl, buildLog, toolExecutions]);

  return {
    isSavingSession,
    deleteTarget, setDeleteTarget,
    loadSessions,
    handleSaveSession,
    handleNewSession,
    handleLoadSession,
    handleDeleteSession,
  };
}
