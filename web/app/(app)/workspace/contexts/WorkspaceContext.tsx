'use client';

import type { AuthModalReason } from '@/components/auth/AuthModal';

/**
 * WorkspaceContext — the workspace's session state, above the page.
 *
 * The provider owns the hooks the page and its Advanced drawer share
 * (useBuildState, useWebSocket, useSessionManager, usePreview, etc.) and
 * sits in [id]/page.tsx, so the socket and session identity belong to the
 * route rather than to whichever surface is rendering.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Message, FileInfo, SavedSession, SteeringItem } from '../types';
import type { GitCommit } from '../hooks/useGitHistory';
import { generateProjectName, isAnonymousUser } from '../utils';
import {
  useUserProfile,
  useModels,
  useBuildState,
  usePreview,
  usePublish,
  useWebSocket,
  useSessionManager,
  useGitHistory,
  useBuildLogPersist,
} from '../hooks';
import type { UseBuildStateReturn } from '../hooks/useBuildState';
import type { UsePreviewReturn } from '../hooks/usePreview';
import type { UseUserProfileReturn } from '../hooks/useUserProfile';
import type { UseModelsReturn } from '../hooks/useModels';
import type { UsePublishReturn } from '../hooks/usePublish';
import type { UseWebSocketReturn } from '../hooks/useWebSocket';
import type { UseSessionManagerReturn } from '../hooks/useSessionManager';
import type { UseGitHistoryReturn } from '../hooks/useGitHistory';
import { usePresence } from '../hooks/usePresence';
import type { PresenceHandlers } from '../hooks/wsHandlers/presenceHandlers';
import { useBuildTasks } from '../hooks/useBuildTasks';
import { useBuildNarrator } from '../hooks/useBuildNarrator';
import { useWorkspaceRouteHandoff } from '../hooks/useWorkspaceRouteHandoff';

// ─── Context shape ──────────────────────────────────────────────

export interface WorkspaceContextValue {
  // Identity
  userProfile: UseUserProfileReturn;
  models: UseModelsReturn;
  modelPricingList: Array<{
    modelId: string;
    provider: string;
    inputCostPerMtok: number;
    outputCostPerMtok: number;
    isCheap: boolean;
    isFree: boolean;
  }> | undefined;
  modelPricingMap: Map<string, { provider: string; inputCostPerMtok: number; outputCostPerMtok: number; isCheap: boolean; isFree: boolean }>;
  modelLabelMap: Map<string, string>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  accountSettings: Record<string, any> | null | undefined;

  // Build
  buildState: UseBuildStateReturn;

  // Project
  projectId: string | null;
  setProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  appName: string;
  setAppName: React.Dispatch<React.SetStateAction<string>>;
  activeTab: string;
  setActiveTab: React.Dispatch<React.SetStateAction<string>>;

  // Messages / files
  messages: Message[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  files: FileInfo[];
  setFiles: React.Dispatch<React.SetStateAction<FileInfo[]>>;

  // Preview
  preview: UsePreviewReturn;

  // Publish
  publish: UsePublishReturn;

  // Git
  gitHistory: UseGitHistoryReturn;

  // WebSocket
  websocket: UseWebSocketReturn;

  // Session
  sessionManager: UseSessionManagerReturn;
  currentSessionId: string;
  setCurrentSessionId: React.Dispatch<React.SetStateAction<string>>;
  savedSessions: SavedSession[];
  setSavedSessions: React.Dispatch<React.SetStateAction<SavedSession[]>>;
  sessionIdRef: React.MutableRefObject<string>;
  saveSessionRef: React.MutableRefObject<(() => Promise<void>) | null>;

  // Plan
  planMarkdown: string | null;
  setPlanMarkdown: React.Dispatch<React.SetStateAction<string | null>>;
  planLoading: boolean;
  setPlanLoading: React.Dispatch<React.SetStateAction<boolean>>;
  revisingPlan: boolean;
  setRevisingPlan: React.Dispatch<React.SetStateAction<boolean>>;

  // UI state shared by the page and its drawer
  latestChatReply: string;
  setLatestChatReply: React.Dispatch<React.SetStateAction<string>>;
  showAuthModal: boolean;
  /** Why the sign-in modal is showing; picks its heading and body (product audit B6). */
  authModalReason: AuthModalReason;
  setAuthModalReason: React.Dispatch<React.SetStateAction<AuthModalReason>>;
  setShowAuthModal: React.Dispatch<React.SetStateAction<boolean>>;

  // Steering queue — pending user steers awaiting the next agent turn
  steeringQueue: SteeringItem[];
  setSteeringQueue: React.Dispatch<React.SetStateAction<SteeringItem[]>>;

  // Navigation
  navigateToWorkspace: (uuid: string) => void;
  urlProjectUuid: string | null;

  // Q-55: Multiplayer presence
  presence: ReturnType<typeof import('../hooks/usePresence').usePresence>;

  // Build pane v1: per-build task list (driven by frontier's task_create/update tools)
  buildTasks: ReturnType<typeof import('../hooks/useBuildTasks').useBuildTasks>;

  // Build pane v2: narrator chat (Glue narration → bubbled "Codebase" voice)
  buildNarrator: ReturnType<typeof import('../hooks/useBuildNarrator').useBuildNarrator>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

// ─── Consumer hook ──────────────────────────────────────────────

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside <WorkspaceProvider>');
  return ctx;
}

/**
 * Non-throwing variant for consumers that must work both inside and
 * outside a WorkspaceProvider (e.g. ProjectSettingsPanel and DeployModal,
 * which render standalone in tests). Returning null lets
 * callers invoke the hook unconditionally and gate feature code on the
 * result — which is the only way to stay compliant with React's rules
 * of hooks when nested hooks follow.
 */
export function useOptionalWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext);
}

// ─── Provider ───────────────────────────────────────────────────

/**
 * @param basePath Route prefix this provider navigates within. Defaults to
 *   `/workspace`. A host mounted under another prefix passes its own so the
 *   session manager's "new session" navigation stays inside that surface.
 */
export function WorkspaceProvider({
  children,
  basePath = '/workspace',
}: { children: React.ReactNode; basePath?: string }) {
  const router = useRouter();
  const params = useParams();
  const routeProjectUuid = typeof params?.id === 'string' ? params.id : null;
  const { urlProjectUuid, adoptWorkspaceRoute } = useWorkspaceRouteHandoff(routeProjectUuid, basePath);
  const { data: authSession } = useSession();
  const settingsIdentity = authSession?.user?.id || authSession?.user?.email || '';
  const accountSettings = useQuery(
    api.accountSettings.get,
    settingsIdentity ? { externalId: settingsIdentity } : 'skip',
  );

  // ─── Core hooks ─────────────────────────────────────────────
  const userProfile = useUserProfile();
  const { userId, setCreditBalance, setCreditBlockedReason, setShowCreditBlockedModal } = userProfile;

  // Q-55: Multiplayer presence
  const presence = usePresence();
  const buildTasks = useBuildTasks();
  const buildNarrator = useBuildNarrator();

  const models = useModels(accountSettings?.preferences.defaultModel);
  const { groupedModelData, setCurrentModel, setSelectedModel, selectedModelRef, sessionModelRestoredRef } = models;

  const modelPricingList = useQuery(api.modelPricing.list, {});
  const modelPricingMap = useMemo(() => {
    const map = new Map<string, { provider: string; inputCostPerMtok: number; outputCostPerMtok: number; isCheap: boolean; isFree: boolean }>();
    if (!modelPricingList) return map;
    for (const row of modelPricingList) {
      map.set(row.modelId, { provider: row.provider, inputCostPerMtok: row.inputCostPerMtok, outputCostPerMtok: row.outputCostPerMtok, isCheap: row.isCheap, isFree: row.isFree });
    }
    return map;
  }, [modelPricingList]);
  const modelLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of groupedModelData) {
      for (const item of group.items) map.set(item.value, item.label);
    }
    return map;
  }, [groupedModelData]);

  const buildState = useBuildState();
  const {
    setIsGenerating, setBuildCompleted, setBuildOutcome,
    setStopCause, setStopMessage, setStopActionHref, setQualityNotes,
    setPreviewReadyEarly, setPreviewContentStarted, setQualityPass,
    setPreservedAttempt, setAttemptDiff, attemptActionRef,
    setProgressSteps, setCurrentProgressStep,
    setTimelineSubtitle, setLatestNarration, setStreamingNarration,
    setLastConfidence, setBuildLog, setBuildCreditsSpent, setLastBuildDurationMs,
    setToolExecutions, setCurrentOutput, currentResponse,
    progressStepsRef, timelineSubtitleRef, latestNarrationRef,
    addLog, isGenerating, buildCompleted, buildLog, toolExecutions,
  } = buildState;

  // ─── Shared page-level state ────────────────────────────────
  const [messages, setMessages] = useState<Message[]>([]);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [appName, setAppName] = useState('');
  const [activeTab, setActiveTab] = useState('preview');

  useEffect(() => {
    setAppName((prev) => prev || generateProjectName());
  }, []);

  const [planMarkdown, setPlanMarkdown] = useState<string | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [revisingPlan, setRevisingPlan] = useState(false);
  const [latestChatReply, setLatestChatReply] = useState('');
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalReason, setAuthModalReason] = useState<AuthModalReason>('generic');
  const [steeringQueue, setSteeringQueue] = useState<SteeringItem[]>([]);

  // Session refs — read sessionId from URL params for share-link join (Q-55)
  const urlSessionId = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('sessionId') || ''
    : '';
  const sessionIdRef = useRef<string>(urlSessionId);
  const saveSessionRef = useRef<(() => Promise<void>) | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState<string>(urlSessionId);
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>([]);

  // Stub setters for hook outputs no surface reads
  const setCanFinishQuestions = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(() => {}, []);
  const setCurrentQuestionNumber = useCallback<React.Dispatch<React.SetStateAction<number>>>(() => {}, []);
  const setOpenSecondaryTabs = useCallback<React.Dispatch<React.SetStateAction<string[]>>>(() => {}, []);
  const [, setGitCommits] = useState<GitCommit[]>([]);
  const [, setGitExpandedCommit] = useState<string | null>(null);
  const [, setGitDiffContent] = useState('');

  // ─── Preview ────────────────────────────────────────────────
  const preview = usePreview(projectId, userId);
  const { setPreviewRefreshKey, setPreviewErrors, setShowPreviewErrors, setWsPreviewOverride } = preview;

  // ─── Publish ────────────────────────────────────────────────
  const publish = usePublish(projectId, userId, appName);
  const { setIsPublished } = publish;

  // ─── Git history ────────────────────────────────────────────
  const gitHistory = useGitHistory(projectId, setFiles, setPreviewRefreshKey);
  const { refreshCommits } = gitHistory;

  // ─── Navigation ─────────────────────────────────────────────
  const navigateToWorkspace = useCallback((uuid: string) => {
    if (uuid === urlProjectUuid) return;
    // Keep the handoff params (create/draft, base/scaffold/prompt) on the canonical URL.
    const params = new URLSearchParams(window.location.search);
    const qs = params.toString();
    router.replace(`${basePath}/${uuid}${qs ? `?${qs}` : ''}`);
  }, [router, basePath, urlProjectUuid]);

  // ─── WebSocket ──────────────────────────────────────────────
  // The socket only ever moves to its own session's project (project-created,
  // session-restored), so it adopts the route instead of navigating.
  const websocket = useWebSocket({
    setMessages, setFiles, setProjectId, setAppName, setActiveTab,
    navigateToWorkspace: adoptWorkspaceRoute,
    setCurrentModel, setSelectedModel, selectedModelRef, sessionModelRestoredRef,
    setIsGenerating, setBuildCompleted, setBuildOutcome, setStopCause, setStopMessage, setStopActionHref, setQualityNotes, setProgressSteps, setCurrentProgressStep,
    setPreviewReadyEarly, setPreviewContentStarted, setQualityPass,
    setPreservedAttempt, setAttemptDiff, attemptActionRef,
    setTimelineSubtitle, setLatestNarration, setStreamingNarration, setLastConfidence,
    setToolExecutions, setCurrentOutput, currentResponse,
    setPlanMarkdown, setPlanLoading, setRevisingPlan,
    setPreviewRefreshKey, setPreviewErrors, setShowPreviewErrors, setWsPreviewOverride,
    setIsPublished, setCanFinishQuestions, setCurrentQuestionNumber, setAuthModalReason,
    setCreditBalance, setCreditBlockedReason, setShowCreditBlockedModal,
    setBuildLog, setBuildCreditsSpent, addLog,
    progressStepsRef, timelineSubtitleRef, latestNarrationRef,
    setLatestChatReply, saveSessionRef, setCurrentSessionId, sessionIdRef,
    setLastBuildDurationMs, setShowAuthModal,
    refreshCommits, userId,
    identityReady: userProfile.identityReady,
    userName: userProfile.userName,
    userEmail: userProfile.userEmail,
    setSteeringQueue,
    // Presence handlers in usePresence are typed against narrower payloads,
    // but the WS dispatcher always passes WsPayload (Record<string, any>),
    // which satisfies them at runtime.
    presenceHandlers: presence as unknown as PresenceHandlers,
    buildTasksHandlers: buildTasks,
    narratorHandlers: buildNarrator,
  });

  // ─── Session Manager ────────────────────────────────────────
  const sessionManager = useSessionManager({
    currentSessionId, setCurrentSessionId,
    sessionIdRef, saveSessionRef,
    savedSessions, setSavedSessions,
    userId,
    ws: websocket.ws,
    connected: websocket.connected,
    isGenerating, messages, files, appName, planMarkdown,
    buildCompleted, activeTab, projectId,
    devServerUrl: preview.devServerUrl,
    buildLog, toolExecutions,
    selectedModel: models.selectedModel,
    currentModel: models.currentModel,
    reconnectWs: websocket.reconnectWs,
    sessionModelRestoredRef: models.sessionModelRestoredRef,
    navigateToWorkspace,
    setMessages, setFiles, setProjectId, setAppName, setActiveTab,
    setCurrentModel, setSelectedModel,
    setIsGenerating, setBuildCompleted,
    setProgressSteps, setCurrentProgressStep,
    setTimelineSubtitle, setLatestNarration,
    setLastConfidence,
    setBuildLog, setToolExecutions,
    setCurrentOutput: buildState.setCurrentOutput,
    setDevServerUrl: preview.setDevServerUrl,
    setPreviewErrors, setShowPreviewErrors,
    setIsPublished,
    setPlanMarkdown, setPlanLoading, setRevisingPlan,
    setCanFinishQuestions, setCurrentQuestionNumber,
    setOpenSecondaryTabs,
    setGitCommits, setGitExpandedCommit, setGitDiffContent,
  });

  // ─── Persist build logs & tool executions to Convex (debounced) ──
  useBuildLogPersist(currentSessionId, userId, buildLog, toolExecutions);

  // Signing in dismisses the anonymous sign-in prompt.
  useEffect(() => {
    if (!isAnonymousUser(userId)) {
      setShowAuthModal(false);
    }
  }, [userId]);

  // ─── Assemble context value ─────────────────────────────────
  const value = useMemo<WorkspaceContextValue>(() => ({
    userProfile, models, modelPricingList, modelPricingMap, modelLabelMap, accountSettings,
    buildState,
    projectId, setProjectId, appName, setAppName, activeTab, setActiveTab,
    messages, setMessages, files, setFiles,
    preview, publish, gitHistory, websocket, sessionManager,
    currentSessionId, setCurrentSessionId, savedSessions, setSavedSessions,
    sessionIdRef, saveSessionRef,
    planMarkdown, setPlanMarkdown, planLoading, setPlanLoading, revisingPlan, setRevisingPlan,
    latestChatReply, setLatestChatReply,
    showAuthModal, setShowAuthModal,
    authModalReason, setAuthModalReason,
    steeringQueue, setSteeringQueue,
    navigateToWorkspace, urlProjectUuid,
    presence,
    buildTasks,
    buildNarrator,
  }), [
    userProfile, models, modelPricingList, modelPricingMap, modelLabelMap, accountSettings,
    buildState,
    projectId, appName, activeTab,
    messages, files,
    preview, publish, gitHistory, websocket, sessionManager,
    currentSessionId, savedSessions,
    planMarkdown, planLoading, revisingPlan,
    latestChatReply, showAuthModal,
    steeringQueue,
    navigateToWorkspace, urlProjectUuid,
    presence,
    buildTasks,
    buildNarrator,
  ]);

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}
