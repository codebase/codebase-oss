'use client';

import { useState, useEffect, useRef, useCallback, useReducer, useMemo } from 'react';
import {
  easyMachineReducer,
  initialEasyMachineState,
  isEasyBuildActive,
  isWorkspaceRestorePending,
  resolveEasySurface,
  RESTORE_TIMEOUT_MS,
  shouldTerminateEasyBuild,
  type EasyState,
} from './easyModeStateMachine';
import { getBuildTerminalLabel } from './buildOutcomeStatus';
import { isPlanAwaitingApproval } from './easyModePlanApproval';
import { useBuildDecisions } from '../hooks/useBuildDecisions';
import { InteractiveQuestionsCard } from '@/components/workspace/InteractiveQuestionsCard';
import { EasyPlanCard } from './EasyPlanCard';
import { QualityNotesCard } from './QualityNotesCard';
import { Button, Group, Text, Tooltip, Burger, Drawer } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useDisclosure } from '@mantine/hooks';
import { useMantineColorScheme } from '@mantine/core';
import { usePathname, useSearchParams } from 'next/navigation';
import { BASE_APPS, isBaseScaffold, isBaseRecipe, baseAppFor } from '@/lib/baseApps';
import { getPushConfig, setBuildNotifyPref } from '@/lib/push';
import { useLocale, useTranslations } from 'next-intl';
import { Aurora } from '@/components/effects/Aurora';
import { BlurText } from '@/components/effects/BlurText';
import { AnimatedContent } from '@/components/effects/AnimatedContent';
import dynamic from 'next/dynamic';

import { IconActivity, IconDownload, IconWorld, IconAdjustmentsHorizontal, IconDeviceMobile, IconDeviceTablet, IconDeviceDesktop, IconExternalLink, IconDeviceGamepad2, IconRefresh } from '@tabler/icons-react';
import { type Attachment } from '@/lib/fileAttachment';
import { createHandoffStorageKey, parseCreateHandoff } from '@/lib/createDraft';

import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { CenteredPromptBar } from './CenteredPromptBar';
import { ProgressOrb } from './ProgressOrb';
import { LiveBuildingView } from './LiveBuildingView';
import { DebugProtocolOverlay } from './DebugProtocolOverlay';
import { LiveStatusLine } from './LiveStatusLine';
import { FirstBuildOverlay, isFollowUpBuild, shouldShowFirstBuildOverlay } from './FirstBuildOverlay';
import { toolStatusActive, toolGlyph, buildCompletionLine } from './toolStatus';
import { WorkspaceSidebar } from './WorkspaceSidebar';
import { SearchSpotlight } from '@/components/layout/SearchSpotlight';
import { AuthModal } from '@/components/auth/AuthModal';
import { CreditBlockedModal } from './CreditBlockedModal';
import { PublishGalleryModal } from './PublishGalleryModal';
import type { Message } from '../types';
import {
  isAnonymousUser,
} from '../utils';
import { requestProjectExport } from '../projectExport';
import { BuildFailurePanel } from './BuildFailurePanel';
import { PreservedAttemptCard } from './PreservedAttemptCard';
import { lastUserPrompt, promptAfterFailure } from './buildFailureCopy';
import { useAutoLoadProject } from '../hooks/useAutoLoadProject';
import { useActiveBuildSync } from '../hooks/useActiveBuildSync';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useSuggestions } from '../hooks/useSuggestions';
import { VisualEditToolbar } from './VisualEditToolbar';
import { CommentOverlay } from './CommentOverlay';
import { DrawOverlay } from './DrawOverlay';
import { DeployButton } from './DeployButton';
import { AdvancedDrawer, workspaceColors, type AdvancedDrawerTab } from './AdvancedDrawer';
import { WorkspaceConversation } from './WorkspaceConversation';
import { DesktopWorkspaceFrame } from './DesktopWorkspaceFrame';
import { useBreakpoint } from '@/lib/hooks';
import { useVisualEditMode } from '../hooks/useVisualEditMode';
import type { VisualEditMode } from '../hooks/useVisualEditMode';
import { useZoom } from '../hooks/useZoom';
import { useComments } from '../hooks/useComments';
import { useDraw } from '../hooks/useDraw';
import { persistWorkspaceSession } from '../hooks/workspaceSessionCache';
import { previewStartupProbe, waitForPreviewStartup } from './previewStartup';
import {
  getLiveRootFile,
  shouldRefreshLiveRoot,
} from './liveRootPreview';

// ─── Easy Mode states ───────────────────────────────────────────
// Visual state is derived from the easyModeStateMachine reducer; see
// easyModeStateMachine.ts for the event grammar and invariants.

/**
 * WorkspacePage owns one build flow. Desktop docks conversation, composer
 * and builder tools beside the preview; compact screens use the drawer.
 *
 * Three visual states:
 * - IDLE: warm Aurora background, hero text, centered prompt bar, floating cards
 * - BUILDING: dimmed background, progress orb, narration feed
 * - COMPLETE: full-bleed preview iframe with follow-up bar
 *
 * Reuses all existing workspace hooks unchanged — the underlying
 * WebSocket protocol, build pipeline, and session persistence are identical.
 */
type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

/** How long a handed-off model waits for its ack before the build starts anyway. */
/** Modes Easy Mode has a mounted handler for. Adding one here without
 *  mounting its overlay reintroduces the placebo buttons this replaced. */
const EASY_EDIT_MODES: readonly VisualEditMode[] = ['comment', 'draw', 'zoom'];

const MODEL_ACK_TIMEOUT_MS = 4000;
// How long a pinned scaffold waits for its ack before the draft is reported unstarted.
const SCAFFOLD_ACK_TIMEOUT_MS = 10_000;

export default function WorkspacePage() {
  const { bp, isDesktop } = useBreakpoint();
  const desktopWorkspace = isDesktop || bp === 'md';
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('workspace');
  const locale = useLocale();
  const isDark = colorScheme === 'dark';
  const [previewViewport, setPreviewViewport] = useState<PreviewViewport>('desktop');
  const [livePreviewStartupReady, setLivePreviewStartupReady] = useState(false);
  const [livePreviewStartupFailed, setLivePreviewStartupFailed] = useState(false);
  const [previewStartupAttempt, setPreviewStartupAttempt] = useState(0);
  const [liveRootPreviewPending, setLiveRootPreviewPending] = useState(false);
  const [liveRootRefreshed, setLiveRootRefreshed] = useState(false);
  const startupReadyUrlRef = useRef<string | null>(null);
  const rootPreviewBuildStartedAtRef = useRef(0);
  const rootPreviewBaselineRef = useRef<string | undefined>(undefined);
  const rootPreviewRefreshedRef = useRef(false);

  // ─── Shared workspace state (owned by WorkspaceProvider) ───────
  const workspace = useWorkspace();
  const {
    userProfile, models, modelPricingList, modelPricingMap, modelLabelMap, accountSettings,
    buildState, preview, publish, websocket, sessionManager,
    messages, setMessages, files, setFiles,
    projectId, setProjectId, appName, setAppName, activeTab, setActiveTab,
    currentSessionId, savedSessions, setSavedSessions,
    sessionIdRef, saveSessionRef,
    planMarkdown, setPlanMarkdown, planLoading, setPlanLoading, revisingPlan, setRevisingPlan,
    latestChatReply, setLatestChatReply,
    showAuthModal, setShowAuthModal, authModalReason, setAuthModalReason,
    navigateToWorkspace, urlProjectUuid,
    buildTasks,
  } = workspace;
  const { resetTasks } = buildTasks;

  const {
    userId, creditBalance, setCreditBalance,
    showCreditBlockedModal, setShowCreditBlockedModal,
    creditBlockedReason, setCreditBlockedReason,
  } = userProfile;
  const { currentModel, setCurrentModel, selectedModel, setSelectedModel, selectedModelRef, sessionModelRestoredRef, groupedModelData } = models;
  const {
    isGenerating, setIsGenerating,
    buildCompleted, setBuildCompleted,
    buildOutcome, setBuildOutcome,
    progressSteps, setProgressSteps,
    currentProgressStep, setCurrentProgressStep,
    setTimelineSubtitle,
    latestNarration, setLatestNarration,
    setStreamingNarration,
    setLastConfidence,
    buildLog, setBuildLog,
    setLastBuildDurationMs,
    toolExecutions, setToolExecutions,
    setCurrentOutput,
    currentResponse,
    progressStepsRef, timelineSubtitleRef, latestNarrationRef,
    addLog,
    stopCause, stopMessage, setStopCause, setStopMessage, stopActionHref,
    qualityNotes, setQualityNotes,
    previewReadyEarly, setPreviewReadyEarly,
    previewContentStarted, setPreviewContentStarted,
    qualityPass, setQualityPass,
    preservedAttempt, attemptDiff, attemptActionRef,
  } = buildState;
  const {
    devServerUrl, setDevServerUrl,
    previewRefreshKey, setPreviewRefreshKey,
    previewErrors, setPreviewErrors,
    setShowPreviewErrors,
    iframeSrc,
    isBuilding: previewIsBuilding,
    reloadPreview,
  } = preview;
  const {
    isPublished, setIsPublished, isPublishing, handlePublish, handleUnpublish, requestPublish,
    publishModalOpen, setPublishModalOpen, publishTitle, setPublishTitle,
    publishDescription, setPublishDescription,
  } = publish;
  const { ws, connected, restoredSessionId, reconnectWs, safeSend, queueSend } = websocket;
  const { handleLoadSession } = sessionManager;
  const lastPreviewErrorSignatureRef = useRef('');
  // "Connecting" is true only before the first socket opens. After that a
  // closed socket is a lost connection the client is retrying, and saying so
  // is the only honest copy.
  const [everConnected, setEverConnected] = useState(false);
  useEffect(() => {
    if (connected) setEverConnected(true);
  }, [connected]);

  const handlePreviewViewportChange = useCallback((viewport: PreviewViewport) => {
    if (viewport === previewViewport) return;
    setPreviewViewport(viewport);
    // Canvas apps commonly calculate scene coordinates at startup. Remounting
    // after the frame size changes makes the device preview reflect that size.
    setPreviewRefreshKey(key => key + 1);
  }, [previewViewport, setPreviewRefreshKey]);

  useEffect(() => {
    if (previewErrors.length === 0) {
      lastPreviewErrorSignatureRef.current = '';
      return;
    }
    const signature = [
      projectId || '',
      previewRefreshKey,
      ...previewErrors.slice(0, 20).map(err =>
        [err.type, err.message, err.source, err.line, err.col].join(':'),
      ),
    ].join('|');
    if (signature === lastPreviewErrorSignatureRef.current) return;
    lastPreviewErrorSignatureRef.current = signature;
    safeSend({ type: 'preview-runtime-error', previewErrors });
  }, [previewErrors, previewRefreshKey, projectId, safeSend]);

  // ─── Sidebar (hover-reveal overlay in easy mode) ───────────────
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [mobileDrawerOpen, { toggle: toggleMobileDrawer, close: closeMobileDrawer }] = useDisclosure(false);
  const pathname = usePathname();
  useEffect(() => {
    closeMobileDrawer();
  }, [pathname, closeMobileDrawer]);
  const sidebarTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleHoverZoneEnter = useCallback(() => {
    if (sidebarPinned) return;
    if (sidebarTimerRef.current) clearTimeout(sidebarTimerRef.current);
    setSidebarVisible(true);
  }, [sidebarPinned]);
  const handleSidebarLeave = useCallback(() => {
    if (sidebarPinned) return;
    sidebarTimerRef.current = setTimeout(() => setSidebarVisible(false), 300);
  }, [sidebarPinned]);
  const handleSidebarEnter = useCallback(() => {
    if (sidebarTimerRef.current) clearTimeout(sidebarTimerRef.current);
  }, []);
  // Reveal the sidebar from the left edge. This was a fixed 25vw × 100vh div,
  // but anything that can receive mouseenter also receives clicks, so it sat
  // invisibly over the left quarter of the workspace and swallowed every click
  // there — the viewport size toggles among them. Watch the pointer instead and
  // keep that area free of hit-testable elements.
  useEffect(() => {
    if (sidebarVisible || sidebarPinned) return;
    const onMove = (event: MouseEvent) => {
      if (event.clientX <= window.innerWidth * 0.25) handleHoverZoneEnter();
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [sidebarVisible, sidebarPinned, handleHoverZoneEnter]);
  const handleToggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      // Expanding pins the sidebar open; collapsing unpins it
      setSidebarPinned(next);
      return next;
    });
  }, []);
  const handleNewChat = sessionManager.handleNewSession;

  // ─── Visual state machine ──────────────────────────────────────
  const [machine, dispatchMachine] = useReducer(easyMachineReducer, initialEasyMachineState);
  const easyState = machine.state;
  const [prompt, setPrompt] = useState('');
  const [showBuildDetails, setShowBuildDetails] = useState(false);
  const [showBuildActivity, setShowBuildActivity] = useState(desktopWorkspace);
  const [debugProtocolOpen, setDebugProtocolOpen] = useState(false);

  // ─── Live task checklist (BUILDING background) ─────────────────
  // The AI's own task list, checked off as it completes each one. Two
  // sources feed it depending on the model path: the native agent loop's
  // structured task store (preferred — has in_progress state), and the
  // codex todo_list path which lands as 'task' entries in the build log.
  // We prefer the structured store and fall back to the log, deduped by text.
  const displayTasks = useMemo(() => {
    if (buildTasks.tasks.length > 0) {
      return buildTasks.tasks
        .filter((task) => task.status !== 'deleted')
        .map((task) => ({
          id: task.id,
          label: task.subject || task.description || task.activeForm || 'Task',
          done: task.status === 'completed',
          active: task.status === 'in_progress',
        }));
    }
    const byText = new Map<string, { id: string; label: string; done: boolean; active: boolean }>();
    for (const entry of buildLog) {
      if (entry.type !== 'task') continue;
      const prev = byText.get(entry.text);
      byText.set(entry.text, {
        id: prev?.id || entry.id,
        label: entry.text,
        done: entry.status === 'done' || !!prev?.done,
        active: false,
      });
    }
    return Array.from(byText.values());
  }, [buildTasks.tasks, buildLog]);
  // Auto-scroll the details feed to the newest entry when it's open.
  useEffect(() => {
    if (!showBuildDetails) return;
    const el = document.getElementById('easy-build-log-panel');
    if (el) el.scrollTop = el.scrollHeight;
  }, [showBuildDetails, buildLog.length]);

  // Keep the live task checklist scrolled to the active/newest task.
  useEffect(() => {
    const el = document.getElementById('easy-tasklist');
    if (el) el.scrollTop = el.scrollHeight;
  }, [displayTasks.length]);

  // ─── Build-complete email notifications ────────────────────────
  // Fetch the user's current preference once. `undefined` => never decided =>
  // show the one-time build-start prompt offering to email them when done.
  const [notifyPref, setNotifyPref] = useState<boolean | undefined | null>(null);
  const [notifySaving, setNotifySaving] = useState(false);
  useEffect(() => {
    // userId falls back to an anon id, so it is always truthy — testing it alone
    // sent every signed-out visitor at a route that can only answer 401.
    if (!userId || isAnonymousUser(userId)) return;
    let alive = true;
    getPushConfig().then((cfg) => {
      if (!alive || !cfg) return;
      setNotifyPref(cfg.notifyBuildComplete);
    });
    return () => { alive = false; };
  }, [userId]);

  const answerNotify = useCallback(async (yes: boolean) => {
    setNotifyPref(yes);
    setNotifySaving(true);
    const saved = await setBuildNotifyPref(yes);
    setNotifySaving(false);
    if (!saved) {
      setNotifyPref(undefined);
      notifications.show({
        title: 'Notification preference not saved',
        message: 'Please try again. We will only hide this offer after your choice is saved.',
        color: 'red',
      });
      return;
    }
    if (yes) {
      notifications.show({
        title: 'Build notification enabled',
        message: 'We will email the address on your account when this build finishes.',
        color: 'green',
      });
    }
  }, []);

  // ─── Visual editing toolbar ────────────────────────────────────
  const visualEdit = useVisualEditMode(isGenerating);
  const zoomState = useZoom(visualEdit.mode === 'zoom');
  const { comments, addComment, updateComment, deleteComment, resolveComment, unresolvedCount } = useComments(projectId, queueSend);
  const drawState = useDraw();
  const annotatingPreview =
    visualEdit.mode === 'comment' || visualEdit.mode === 'draw' || visualEdit.mode === 'zoom';

  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  // IDs of adaptive questions already auto-answered in the current build.

  // ─── Curated handoffs ──────────────────────────────────────────
  // Launched from the Base builder as
  // /workspace?base=1&scaffold=scaffold-base&recipe=…&prompt=…
  // Base mode pins the Base scaffold (so the build can't drift to a generic
  // one) plus the recipe the card chose (payments/social/game/mint), themes
  // the hero/chips for onchain apps, and auto-starts the build from the
  // handed-in prompt. Same engine + build view as Easy Mode.
  //
  // Create uses the same handoff path but stores the private brief and uploaded
  // references in sessionStorage instead of leaking them into the URL.
  const searchParams = useSearchParams();
  const createMode = searchParams.get('create') === '1';
  const createDraftId = searchParams.get('draft');
  const [createHandoff] = useState(() => {
    if (typeof window === 'undefined' || !createDraftId) return null;
    return parseCreateHandoff(sessionStorage.getItem(createHandoffStorageKey(createDraftId)));
  });
  const pinnedScaffold = createHandoff?.scaffoldId || searchParams.get('scaffold');
  const requestedRecipe = createHandoff?.recipe ?? searchParams.get('recipe');
  // The recipe only means something on the Base scaffold; an unknown id is
  // dropped here so the backend never sees one it would reject.
  const pinnedRecipe = isBaseScaffold(pinnedScaffold) && isBaseRecipe(requestedRecipe) ? requestedRecipe : null;
  const baseMode = searchParams.get('base') === '1' || isBaseScaffold(pinnedScaffold);
  const baseApp = baseAppFor(pinnedRecipe);
  const handoffMode = baseMode || createMode;
  const initialPrompt = createHandoff?.agentPrompt || searchParams.get('prompt') || '';
  const visibleInitialPrompt = createHandoff?.brief || searchParams.get('prompt') || '';
  const initialAttachments = useMemo(() => createHandoff?.attachments || [], [createHandoff]);
  const pinnedModel = createHandoff?.modelId || null;
  const [handoffPinnedReady, setHandoffPinnedReady] = useState(false);
  const [handoffModelReady, setHandoffModelReady] = useState(false);

  // Rotating hero headlines
  const HEADLINES = t.raw('easy.headlines') as string[];
  const [headline] = useState(() =>
    baseMode
      ? 'Ship a Base app.'
      : createMode
        ? 'Create a draft.'
        : HEADLINES[Math.floor(Math.random() * HEADLINES.length)]!,
  );

  // Suggestions — base mode shows curated onchain examples; otherwise the
  // shuffled Convex prompt library.
  const librarySuggestions = useSuggestions(4);
  // Fallback examples so a brand-new user never sees a blank prompt bar while the
  // Convex prompt library loads (or if it's empty).
  const fallbackSuggestions = [
    { prompt: 'A to-do list app: add tasks, mark them done, filter, and save to localStorage', label: 'To-do list' },
    { prompt: 'A pomodoro focus timer with start, pause, reset, and a session counter', label: 'Pomodoro timer' },
    { prompt: 'A personal portfolio: a hero intro, a project card grid, and a contact section', label: 'Portfolio site' },
    { prompt: 'An expense tracker: add expenses with categories and show a running total', label: 'Expense tracker' },
  ];
  const suggestions = baseMode
    ? (baseApp ? baseApp.examples : BASE_APPS.flatMap((a) => a.examples).slice(0, 4))
        .map((ex) => ({ prompt: ex, label: ex }))
    : (librarySuggestions && librarySuggestions.length > 0 ? librarySuggestions : fallbackSuggestions);

  // ─── Auto-load project from URL ───────────────────────────────
  const urlProject = useQuery(
    api.projects.getByUuid,
    urlProjectUuid ? { uuid: urlProjectUuid, viewerUserId: userId } : 'skip'
  );
  useAutoLoadProject(urlProjectUuid, urlProject, currentSessionId, isGenerating, handleLoadSession);

  // A project route must never fall back to the Create hero while its durable
  // session or preview is still hydrating. Keep that interval explicit rather
  // than guessing with a timer.
  const restorePending = isWorkspaceRestorePending({
    urlProjectUuid,
    urlProject,
    currentSessionId,
    snapshotSessionId: restoredSessionId,
    projectId,
    buildOutcome,
    buildCompleted,
  });
  // Restoring is a hydration interval, not a resting state. Once it has shown
  // for RESTORE_TIMEOUT_MS the surface becomes a failure the user can act on
  // (T1.2): the restoring surface has no prompt bar, retry, or error, so a
  // dead subscription used to strand them with a pulsing dot indefinitely.
  // ─── Decisions the user makes (product audit B5) ──────────────
  // Easy Mode used to answer the AI's questions with option 1 and approve the
  // plan 300 ms after it arrived, without showing either. Both are now cards
  // the user acts on, and the build surface waits for them.
  const decisions = useBuildDecisions({
    ws, safeSend, messages, setMessages, setIsGenerating, setCurrentOutput,
    setCurrentProgressStep, setPlanLoading, urlProjectUuid, currentSessionId,
  });
  const planAwaitingApproval = isPlanAwaitingApproval({ planMarkdown, planLoading, revisingPlan, isGenerating, buildCompleted });
  const awaitingUser = Boolean(decisions.openQuestion) || planAwaitingApproval;

  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const provisionalSurface = resolveEasySurface({
    machineState: easyState,
    isGenerating,
    buildCompleted,
    buildOutcome,
    hasPreview: Boolean(iframeSrc),
    previewIsBuilding,
    restorePending,
    awaitingUser,
  });
  useEffect(() => {
    if (provisionalSurface !== 'restoring') {
      setRestoreTimedOut(false);
      return;
    }
    const id = setTimeout(() => setRestoreTimedOut(true), RESTORE_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [provisionalSurface, restoreAttempt]);
  const easySurface = resolveEasySurface({
    machineState: easyState,
    isGenerating,
    buildCompleted,
    buildOutcome,
    hasPreview: Boolean(iframeSrc),
    previewIsBuilding,
    restorePending,
    restoreTimedOut,
    awaitingUser,
  });
  // Retry in place: a fresh socket asks the server for the session snapshot,
  // and the preview re-derives from current project state with a new token.
  // A full page reload would drop both and start the same wait over.
  const retryRestore = useCallback(() => {
    setRestoreTimedOut(false);
    setRestoreAttempt((attempt) => attempt + 1);
    reloadPreview();
    reconnectWs();
  }, [reloadPreview, reconnectWs]);
  const surfaceIsBuilding = easySurface === 'building';
  const easyBuildActive = isEasyBuildActive(isGenerating, buildOutcome);
  const liveDraftVisible = surfaceIsBuilding && Boolean(iframeSrc) && !showBuildActivity;
  // First builds cover the scaffold starter with the building state until
  // the live preview shows real output; follow-ups keep the user's app.
  const settledMachineStateRef = useRef<EasyState>('idle');
  const [buildIsFollowUp, setBuildIsFollowUp] = useState(false);
  useEffect(() => {
    if (machine.state !== 'building') {
      settledMachineStateRef.current = machine.state;
      return;
    }
    setBuildIsFollowUp(isFollowUpBuild({ settledState: settledMachineStateRef.current, buildCompleted }));
  }, [machine.state, machine.buildStartedAt, buildCompleted]);
  const showFirstBuildOverlay = shouldShowFirstBuildOverlay({
    liveDraftVisible,
    followUp: buildIsFollowUp,
    liveRootRefreshed,
    previewReadyEarly,
    previewContentStarted,
  });
  // Once the backend has announced the app servable, the remaining work is a
  // quality pass: name it as such wherever the build's status is shown.
  const polishingStep = previewReadyEarly
    ? (qualityPass?.message || 'You can use your app now; checks are finishing in the background')
    : null;
  const liveBuildExecution = [...toolExecutions].reverse().find((e) => e.status === 'executing');
  const liveBuildAction = (liveBuildExecution
    ? toolStatusActive(liveBuildExecution.name, liveBuildExecution.args)
    : currentProgressStep) || null;
  const liveBuildGlyph = liveBuildExecution ? toolGlyph(liveBuildExecution.name) : null;
  const liveRootFile = useMemo(() => getLiveRootFile(files), [files]);
  const liveRootContent = liveRootFile?.content;

  // A proxy 502 loaded before Vite starts cannot receive HMR updates. Probe
  // until the first usable response, then mount the Easy Mode iframe once.
  // Subsequent source edits stay on Vite's live client; this does not refresh
  // the iframe per file or hide a known preview during follow-up turns.
  // A private preview on its own origin is probed through the platform: the
  // browser holds no access cookie for it until the iframe mounts.
  useEffect(() => {
    if (!liveDraftVisible || !devServerUrl) return;
    if (startupReadyUrlRef.current === devServerUrl) {
      setLivePreviewStartupReady(true);
      return;
    }

    const controller = new AbortController();
    setLivePreviewStartupReady(false);
    setLivePreviewStartupFailed(false);

    void waitForPreviewStartup({
      probe: previewStartupProbe({ previewUrl: devServerUrl }),
      signal: controller.signal,
    }).then((ready) => {
      if (controller.signal.aborted) return;
      if (!ready) {
        setLivePreviewStartupFailed(true);
        return;
      }
      startupReadyUrlRef.current = devServerUrl;
      setLivePreviewStartupReady(true);
      setPreviewRefreshKey((key) => key + 1);
    });

    return () => controller.abort();
  }, [devServerUrl, liveDraftVisible, previewStartupAttempt, setPreviewRefreshKey]);

  // Vite HMR is the normal path, but a browser can miss the socket update
  // while the baseline preview is starting. Probe the first changed root
  // module until Vite can compile its local imports, then remount once. This
  // keeps a usable starter visible while a model is still writing support
  // files instead of replacing it with Vite's transient error overlay.
  useEffect(() => {
    if (machine.state !== 'building' || machine.buildStartedAt <= 0) return;

    if (rootPreviewBuildStartedAtRef.current !== machine.buildStartedAt) {
      rootPreviewBuildStartedAtRef.current = machine.buildStartedAt;
      rootPreviewBaselineRef.current = liveRootContent;
      rootPreviewRefreshedRef.current = false;
      setLiveRootRefreshed(false);
      setLiveRootPreviewPending(false);
      return;
    }

    if (!liveDraftVisible || !devServerUrl || !liveRootFile || !shouldRefreshLiveRoot({
      baselineContent: rootPreviewBaselineRef.current,
      currentContent: liveRootContent,
      previewReady: livePreviewStartupReady,
      alreadyRefreshed: rootPreviewRefreshedRef.current,
    })) return;

    const controller = new AbortController();
    setLiveRootPreviewPending(true);
    void waitForPreviewStartup({
      probe: previewStartupProbe({ previewUrl: devServerUrl, path: liveRootFile.path }),
      signal: controller.signal,
    }).then((ready) => {
      if (controller.signal.aborted) return;
      if (!ready) {
        // Keep the current preview rather than an endless update overlay.
        setLiveRootPreviewPending(false);
        return;
      }
      rootPreviewRefreshedRef.current = true;
      setLiveRootRefreshed(true);
      setLiveRootPreviewPending(false);
      setPreviewRefreshKey((key) => key + 1);
    });

    return () => controller.abort();
  }, [
    devServerUrl,
    liveDraftVisible,
    livePreviewStartupReady,
    liveRootFile,
    liveRootContent,
    machine.buildStartedAt,
    machine.state,
    setPreviewRefreshKey,
  ]);

  // Keep the app shell aligned with Easy Mode. Without this writer the main
  // surface can reach a terminal state while the sidebar still says building.
  useActiveBuildSync({
    projectUuid: urlProjectUuid,
    sessionId: currentSessionId,
    isGenerating: surfaceIsBuilding,
    buildCompleted,
    buildOutcome,
    step: previewReadyEarly ? 'Ready — still polishing' : currentProgressStep,
  });

  // ─── State machine transitions (driven by easyModeStateMachine) ──

  // Sync from shared context. A remount while the provider already holds a
  // build lands here with isGenerating/buildCompleted set; URL navigation
  // lands here with both false and the flags flip true asynchronously after handleLoadSession.
  // We dispatch only while still in 'idle' so we never stomp on a
  // BUILD_STARTED that has already advanced the machine. The reducer's
  // BUILD_COMPLETED branch (which now accepts idle→complete) and the
  // wasGeneratingRef edge effect cover the post-idle transitions.
  useEffect(() => {
    if (machine.state !== 'idle') return;
    if (!isGenerating && !buildCompleted) return;
    // A mobile tab that lost focus (screen off) commonly reloads on resume.
    // When the backend reports the build is still running, recover the
    // ORIGINAL start time persisted at BUILD_STARTED so the orb's elapsed-
    // time progress resumes from where it was instead of restarting near 1%.
    let restoredStart: number | undefined;
    if (isGenerating && urlProjectUuid) {
      try {
        const raw = localStorage.getItem(`codebase_easy_build_start_${urlProjectUuid}`);
        const parsed = raw ? parseInt(raw, 10) : NaN;
        if (Number.isFinite(parsed) && parsed > 0) restoredStart = parsed;
      } catch { /* localStorage unavailable — fall back to reconnect time */ }
    }
    dispatchMachine({
      type: 'SESSION_RESTORED',
      buildRunning: isGenerating,
      buildCompleted: buildCompleted,
      buildStartedAt: restoredStart,
    });
  }, [isGenerating, buildCompleted, machine.state, urlProjectUuid]);

  // Every fresh session snapshot (a reconnect) that reports no running build
  // ends a build the orb still shows as live; see SESSION_RESTORED.
  useEffect(() => {
    if (!restoredSessionId || isGenerating) return;
    dispatchMachine({
      type: 'SESSION_RESTORED',
      buildRunning: false,
      buildCompleted,
      hasPreview: buildCompleted || !!iframeSrc,
    });
    // Only a new snapshot should trigger this, not later flag changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoredSessionId]);

  // Persist the build's start timestamp across reloads, keyed by the URL
  // project UUID (stable across a reload). The SESSION_RESTORED handler reads
  // it back so a mid-build mobile reload resumes the progress curve. We only
  // clear once a build has actually run this session — clearing on the initial
  // idle mount would wipe the timestamp before WS session-restore arrives.
  const everBuiltRef = useRef(false);
  const completionToastRef = useRef(false);
  useEffect(() => {
    if (!urlProjectUuid) return;
    const key = `codebase_easy_build_start_${urlProjectUuid}`;
    try {
      if (machine.state === 'building' && machine.buildStartedAt > 0) {
        everBuiltRef.current = true;
        localStorage.setItem(key, String(machine.buildStartedAt));
      } else if (everBuiltRef.current) {
        localStorage.removeItem(key);
      }
    } catch { /* quota / private mode — non-fatal */ }
  }, [machine.state, machine.buildStartedAt, urlProjectUuid]);

  // Pin the project→session mapping while a build is running. On reload,
  // useWebSocket resolves the session via GET /project/:id/session, but that
  // 404s early in a build (the project isn't persisted yet) — so without a
  // client-side cache it mints a FRESH session, orphaning the live build and
  // dropping the user back to the idle hero. Caching the active session under
  // the project UUID lets a mid-build refresh reconnect to the same running
  // session (which then replays buildRunning + the restored start time).
  useEffect(() => {
    if (machine.state !== 'building') return;
    persistWorkspaceSession(urlProjectUuid, currentSessionId);
  }, [machine.state, urlProjectUuid, currentSessionId]);


  // isGenerating is a model/pipeline phase signal, not the user-visible build
  // lifecycle. Compaction, questions, and plan handoffs can all lower it while
  // the submitted request is still active. Only explicit terminal events or
  // the stall guard below may leave the building surface.
  const wasGeneratingRef = useRef(false);
  useEffect(() => {
    const was = wasGeneratingRef.current;
    if (!was && isGenerating) {
      dispatchMachine({ type: 'BUILD_STARTED', at: Date.now() });
    }
    wasGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  // Desktop starts on detailed activity; compact screens retain the live
  // preview. This changes presentation, never the build lifecycle.
  useEffect(() => {
    if (machine.state === 'building' && machine.buildStartedAt > 0) {
      setShowBuildActivity(desktopWorkspace);
    }
  }, [machine.buildStartedAt, machine.state, desktopWorkspace]);

  // BUILD_COMPLETED when backend confirms completion.
  // Pass hasPreview=true unconditionally — the Convex previewState
  // subscription will populate the iframe reactively. Waiting here
  // for iframeSrc caused the UI to wedge in 'building' when the
  // Convex mutation hadn't propagated yet.
  useEffect(() => {
    if (!buildCompleted || shouldTerminateEasyBuild(buildOutcome)) {
      completionToastRef.current = false; // re-arm for the next build
      return;
    }
    // One-shot celebratory summary: "Built your app in 2m 14s".
    if (!completionToastRef.current && everBuiltRef.current && machine.buildStartedAt > 0) {
      completionToastRef.current = true;
      const seed = Math.floor(machine.buildStartedAt / 1000);
      notifications.show({
        message: `🎉 ${buildCompletionLine(Date.now() - machine.buildStartedAt, seed)}`,
        color: 'green',
        autoClose: 5000,
      });
    }
    dispatchMachine({ type: 'BUILD_COMPLETED', hasPreview: true });
  }, [buildCompleted, buildOutcome, machine.buildStartedAt]);

  // Explicit terminal failures and access gates must win over buildAlive.
  // BUILD_ABORTED intentionally ignores transient isGenerating gaps after
  // progress has arrived, but a concrete backend outcome is not a pipeline
  // handoff. Without this event Easy Mode can remain on a fake live orb after
  // the backend has already rejected or failed the job.
  useEffect(() => {
    // An explicit terminal outcome is authoritative. Late task/progress or
    // restored-preview events can briefly reassert isGenerating/buildCompleted
    // after Stop; allowing those stale flags to veto an abort leaves the user
    // trapped on a live build screen that the backend has already terminated.
    if (!shouldTerminateEasyBuild(buildOutcome)) return;
    dispatchMachine({ type: 'BUILD_TERMINATED', hasPreview: buildCompleted || !!iframeSrc });
  }, [buildCompleted, buildOutcome, iframeSrc]);

  // BUILD_PROGRESS whenever a new progress step lands
  useEffect(() => {
    if (progressSteps.length > 0) {
      dispatchMachine({ type: 'BUILD_PROGRESS', at: Date.now() });
    }
  }, [progressSteps.length]);

  // Stall guard: if we have been in BUILDING for >90s with zero progress
  // events, recover to idle. Prevents the wedge when the backend dies mid-stream.
  // The timeout is generous to accommodate the full question → plan → build pipeline
  // which runs transparently in Easy Mode.
  useEffect(() => {
    if (easyState !== 'building') return;
    const id = setInterval(() => {
      dispatchMachine({ type: 'TICK', now: Date.now(), stallMs: 90_000 });
    }, 5_000);
    return () => clearInterval(id);
  }, [easyState]);

  // The guard above only resets the reducer. The rendered surface also says
  // "building" whenever the shared isGenerating flag is true, and a socket
  // that died mid-stream never clears that flag — so the orb stayed up after
  // the reducer had already given up (T1.2). If the surface is building on
  // the strength of that flag alone for the same stall window, clear it.
  useEffect(() => {
    if (easySurface !== 'building' || easyState === 'building') return;
    const id = setTimeout(() => setIsGenerating(false), 90_000);
    return () => clearTimeout(id);
  }, [easySurface, easyState, setIsGenerating]);


  // ─── Failed build: keep the prompt ────────────────────────────
  // Submitting clears the prompt bar. If that build then fails, an empty bar
  // is a dead end, so the prompt comes back for a retry or an edit.
  const [lastSubmittedPrompt, setLastSubmittedPrompt] = useState<string | null>(null);
  const buildFailed = shouldTerminateEasyBuild(buildOutcome);
  // After a reload a refused build's prompt is only in the restored transcript.
  const retryPrompt = lastSubmittedPrompt
    ?? (buildFailed && stopCause === 'build_rejected' ? lastUserPrompt(messages) : null);
  useEffect(() => {
    if (!buildFailed) return;
    setPrompt((current) => promptAfterFailure(current, retryPrompt));
  }, [buildFailed, retryPrompt]);
  const focusPrompt = useCallback(() => {
    setTimeout(() => chatInputRef.current?.focus(), 50);
  }, []);
  const openFailureSignIn = useCallback(() => {
    setAuthModalReason('generic');
    setShowAuthModal(true);
  }, [setAuthModalReason, setShowAuthModal]);

  // ─── Send handler ─────────────────────────────────────────────
  const handleSend = useCallback((text?: string, attachments?: Attachment[], displayText?: string) => {
    const msg = (text || prompt).trim();
    const visibleMessage = displayText?.trim() || msg;
    const hasAttachments = !!(attachments && attachments.length);
    if ((!msg && !hasAttachments) || !ws || easyBuildActive) return false;

    persistWorkspaceSession(urlProjectUuid, currentSessionId);

    const now = Date.now();
    const userMessage: Message = {
      id: `user-${now}`,
      role: 'user',
      content: visibleMessage,
      timestamp: new Date().toISOString(),
    };
    const assistantMessage: Message = {
      id: `assistant-${now}`,
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMessage, assistantMessage]);
    setLastSubmittedPrompt(msg);
    setPrompt('');
    setIsGenerating(true);
    setProgressSteps([]);
    setBuildLog([]);
    setToolExecutions([]);
    resetTasks();
    setPreviewErrors([]);
    setShowPreviewErrors(false);
    setBuildCompleted(false);
    setBuildOutcome(null);
    setStopCause(null);
    setStopMessage(null);
    setPreviewReadyEarly(false);
    setPreviewContentStarted(false);
    setQualityPass(null);
    setTimelineSubtitle('');
    setLatestNarration('');
    setLastConfidence(null);
    setCurrentProgressStep(t('advanced.progress.analyzing'));
    currentResponse.current = '';
    dispatchMachine({ type: 'BUILD_STARTED', at: Date.now() });

    const sent = safeSend({
      type: 'message',
      message: msg,
      attachments: hasAttachments ? attachments : undefined,
      initialBuildMode: 'direct',
    });
    if (!sent) {
      setIsGenerating(false);
      setCurrentProgressStep('');
      notifications.show({
        title: t('notifications.connectionLostTitle'),
        message: t('notifications.connectionLostMessage'),
        color: 'red',
      });
    }
    return sent;
  }, [
    prompt, ws, easyBuildActive, safeSend,
    setMessages, setIsGenerating, setProgressSteps, setBuildLog,
    setPreviewErrors, setShowPreviewErrors, setTimelineSubtitle,
    setLatestNarration, setLastConfidence, setCurrentProgressStep,
    setBuildCompleted, setBuildOutcome, setStopCause, setStopMessage, setPreviewReadyEarly, setPreviewContentStarted, setQualityPass, setToolExecutions,
    resetTasks, urlProjectUuid, currentSessionId,
    currentResponse,
    t,
  ]);

  const handleUsePlanMarkdown = useCallback((markdown: string) => {
    const plan = markdown.trim();
    if (!plan || !ws || easyBuildActive) return;

    persistWorkspaceSession(urlProjectUuid, currentSessionId);

    const now = Date.now();
    const sent = safeSend({
      type: 'import-plan',
      markdown: plan,
      startImmediately: true,
    });

    if (!sent) {
      notifications.show({
        title: t('notifications.connectionLostTitle'),
        message: t('notifications.connectionLostMessage'),
        color: 'red',
      });
      return;
    }

    setMessages(prev => [...prev, {
      id: `user-plan-${now}`,
      role: 'user',
      content: t('advanced.messages.uploadedPlan'),
      timestamp: new Date().toISOString(),
    }]);
    setPrompt('');
    setPlanMarkdown(plan);
    setPlanLoading(false);
    setRevisingPlan(false);
    setIsGenerating(true);
    setProgressSteps([]);
    setBuildLog([]);
    setToolExecutions([]);
    resetTasks();
    setPreviewErrors([]);
    setShowPreviewErrors(false);
    setBuildCompleted(false);
    setBuildOutcome(null);
    setStopCause(null);
    setStopMessage(null);
    setPreviewReadyEarly(false);
    setQualityPass(null);
    setTimelineSubtitle('');
    setLatestNarration('');
    setLastConfidence(null);
    setCurrentProgressStep(t('advanced.progress.startingFromPlan'));
    currentResponse.current = '';
    dispatchMachine({ type: 'BUILD_STARTED', at: Date.now() });
  }, [
    ws, easyBuildActive, safeSend, setMessages, setPrompt, setPlanMarkdown,
    setPlanLoading, setRevisingPlan, setIsGenerating, setProgressSteps,
    setBuildLog, setPreviewErrors, setShowPreviewErrors, setTimelineSubtitle,
    setLatestNarration, setLastConfidence, setCurrentProgressStep,
    setBuildCompleted, setBuildOutcome, setStopCause, setStopMessage, setPreviewReadyEarly, setQualityPass, setToolExecutions,
    resetTasks, urlProjectUuid, currentSessionId,
    currentResponse,
    t,
  ]);

  // ─── Curated handoff: pin scaffold, then start the private brief ─────
  // Wait for the backend acknowledgement before sending so neither Base nor
  // Create can accidentally start on the generic resolver.
  const handoffAutoStartedRef = useRef(false);
  useEffect(() => {
    handoffAutoStartedRef.current = false;
    setHandoffPinnedReady(!handoffMode || !pinnedScaffold);
    setHandoffModelReady(!handoffMode || !pinnedModel);
  }, [handoffMode, pinnedScaffold, pinnedModel, initialPrompt]);

  // Create chooses the model before the build exists, so it travels in the
  // handoff and has to be applied — and acknowledged — before the first
  // message. Without this gate the build runs on the workspace default, which
  // is how a /create draft ended up on a model the user had not picked.
  useEffect(() => {
    if (!handoffMode || !pinnedModel) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const onMessage = (event: MessageEvent) => {
      try {
        const parsed = JSON.parse(event.data);
        if (parsed?.type === 'model-changed' && parsed.model === pinnedModel) {
          setHandoffModelReady(true);
        }
      } catch {
        // Ignore non-JSON socket frames.
      }
    };
    ws.addEventListener('message', onMessage);
    setSelectedModel(pinnedModel);
    const sent = safeSend({ type: 'set-model', modelId: pinnedModel });
    if (!sent) {
      ws.removeEventListener('message', onMessage);
      return;
    }
    // A lost ack must not strand the draft. Starting on the default model is a
    // worse outcome than honouring the choice, and a far better one than a
    // build that never starts at all.
    const ackTimeout = setTimeout(() => setHandoffModelReady(true), MODEL_ACK_TIMEOUT_MS);
    return () => {
      clearTimeout(ackTimeout);
      ws.removeEventListener('message', onMessage);
    };
  }, [handoffMode, ws, connected, pinnedModel, safeSend, setSelectedModel]);

  useEffect(() => {
    if (!handoffMode || !pinnedScaffold) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const ack: { timer?: ReturnType<typeof setTimeout> } = {};
    const onMessage = (event: MessageEvent) => {
      try {
        const parsed = JSON.parse(event.data);
        if (parsed?.type === 'scaffold-changed' && parsed.scaffoldId === pinnedScaffold) {
          clearTimeout(ack.timer);
          setHandoffPinnedReady(true);
        }
      } catch {
        // Ignore non-JSON socket frames.
      }
    };
    ws.addEventListener('message', onMessage);
    const sent = safeSend({ type: 'set-scaffold', scaffoldId: pinnedScaffold, recipe: pinnedRecipe });
    if (!sent) {
      ws.removeEventListener('message', onMessage);
      return;
    }
    // If the scaffold ack never comes, say
    // so instead of sitting on an idle hero forever with the draft unsent
    // (T1.2). The draft stays in sessionStorage; a reload retries it.
    ack.timer = setTimeout(() => {
      handoffAutoStartedRef.current = true;
      notifications.show({
        id: `easy-handoff-${pinnedScaffold}`,
        color: 'yellow',
        autoClose: false,
        title: 'Draft not started',
        message: 'Your draft is saved. Reconnect or reload to try again.',
      });
    }, SCAFFOLD_ACK_TIMEOUT_MS);
    return () => {
      clearTimeout(ack.timer);
      ws.removeEventListener('message', onMessage);
    };
  }, [handoffMode, ws, connected, pinnedScaffold, pinnedRecipe, safeSend]);

  useEffect(() => {
    if (!handoffMode || handoffAutoStartedRef.current) return;
    if (!ws || ws.readyState !== WebSocket.OPEN || !handoffPinnedReady || !handoffModelReady) return;
    // Auto-start only from a clean idle state so a mid-build reload (which
    // restores to 'building') never re-fires the build.
    if (initialPrompt && !isGenerating && easySurface === 'idle') {
      handoffAutoStartedRef.current = true;
      const sent = handleSend(initialPrompt, initialAttachments, visibleInitialPrompt);
      if (sent && createDraftId) {
        sessionStorage.removeItem(createHandoffStorageKey(createDraftId));
      }
    } else if (!initialPrompt) {
      handoffAutoStartedRef.current = true; // scaffold pinned; user will type
    }
  }, [
    handoffMode,
    ws,
    handoffPinnedReady,
    handoffModelReady,
    initialPrompt,
    initialAttachments,
    visibleInitialPrompt,
    isGenerating,
    easySurface,
    handleSend,
    createDraftId,
  ]);

  // ─── /templates handoff ───────────────────────────────────────
  // The templates pages leave the prompt in localStorage and open a fresh
  // workspace. Fill the prompt bar from it; "Quick build" also starts it once
  // the socket is up, as a direct build like every other first message.
  const [templateQuickBuild, setTemplateQuickBuild] = useState<string | null>(null);
  useEffect(() => {
    let templatePrompt: string | null = null;
    try {
      templatePrompt = localStorage.getItem('codebase_template_prompt');
      const templateName = localStorage.getItem('codebase_template_name');
      const quickBuild = localStorage.getItem('codebase_quick_build') === '1';
      if (!templatePrompt) return;
      setPrompt(templatePrompt);
      if (templateName) setAppName(templateName);
      if (quickBuild) setTemplateQuickBuild(templatePrompt);
      // Consume it so a refresh does not refill or rebuild.
      localStorage.removeItem('codebase_template_prompt');
      localStorage.removeItem('codebase_template_name');
      localStorage.removeItem('codebase_quick_build');
    } catch { /* localStorage unavailable in private browsing */ }
    if (templatePrompt) setTimeout(() => chatInputRef.current?.focus(), 200);
  }, [setAppName]);
  useEffect(() => {
    if (!templateQuickBuild) return;
    if (!connected || !ws || ws.readyState !== WebSocket.OPEN) return;
    if (isGenerating || easySurface !== 'idle') return;
    setTemplateQuickBuild(null);
    handleSend(templateQuickBuild);
  }, [templateQuickBuild, connected, ws, isGenerating, easySurface, handleSend]);

  const handleStopBuild = useCallback(() => {
    // safeSend reads wsRef.current and queues through reconnects. Checking the
    // render-time socket here can suppress Stop after a reconnect even while
    // the replacement socket is open and the build is visibly progressing.
    if (!safeSend({ type: 'stop' })) return;

    // Stop is a user-authored terminal action. Apply it optimistically so the
    // preview returns immediately instead of depending on the ordering of a
    // stopped acknowledgement versus late progress/completion frames. The
    // backend still owns the actual abort and sends the durable stop message.
    setIsGenerating(false);
    setBuildCompleted(!!iframeSrc);
    setBuildOutcome('aborted');
    setStopCause('user-cancelled');
    setStopMessage('Build stopped by user.');
    setCurrentProgressStep('');
    dispatchMachine({ type: 'BUILD_TERMINATED', hasPreview: !!iframeSrc });
  }, [
    safeSend,
    iframeSrc,
    setBuildCompleted,
    setBuildOutcome,
    setCurrentProgressStep,
    setIsGenerating,
    setStopCause,
    setStopMessage,
  ]);

  // ─── Follow-up (post-build refinement) ────────────────────────
  const handleFollowUp = useCallback((text?: string, attachments?: Attachment[]) => {
    const msg = (text || prompt).trim();
    const hasAttachments = !!(attachments && attachments.length);
    if ((!msg && !hasAttachments) || !ws || easyBuildActive) return;

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: msg,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMessage]);
    setLastSubmittedPrompt(msg);
    setPrompt('');
    setBuildCompleted(false);
    setBuildOutcome(null);
    setStopCause(null);
    setStopMessage(null);
    setPreviewReadyEarly(false);
    setQualityPass(null);
    setIsGenerating(true);
    setProgressSteps([]);
    setBuildLog([]);
    setToolExecutions([]);
    resetTasks();
    setShowBuildDetails(false);
    setCurrentProgressStep(t('advanced.progress.analyzing'));
    currentResponse.current = '';
    dispatchMachine({ type: 'BUILD_STARTED', at: Date.now() });

    const sent = safeSend({ type: 'message', message: msg, attachments: hasAttachments ? attachments : undefined, previewErrors: previewErrors.length > 0 ? previewErrors : undefined });
    if (!sent) {
      // Nothing was queued: put the draft back so the user can resend.
      setIsGenerating(false);
      setCurrentProgressStep('');
      setPrompt(msg);
      notifications.show({
        title: t('notifications.connectionLostTitle'),
        message: t('notifications.connectionLostMessage'),
        color: 'red',
      });
      return;
    }
    if (previewErrors.length > 0) setPreviewErrors([]);
  }, [
    prompt, ws, easyBuildActive, safeSend, previewErrors, setMessages, setPrompt,
    setBuildCompleted, setBuildOutcome, setStopCause, setStopMessage, setPreviewReadyEarly, setQualityPass, setIsGenerating,
    setPreviewErrors, setProgressSteps, setBuildLog, setToolExecutions,
    setCurrentProgressStep, currentResponse, resetTasks, t,
  ]);

  // ─── Quality notes (launch T1.3) ──────────────────────────────
  // Advisory findings from a build that passed. Nothing runs on its own:
  // the user picks notes to fix, which starts a follow-up build the backend
  // composes from those notes, or dismisses them.
  const handleFixQualityNotes = useCallback((noteIds: string[]) => {
    if (!qualityNotes || easyBuildActive) return;
    const titles = [...qualityNotes.primary, ...qualityNotes.more]
      .filter((note) => noteIds.includes(note.id))
      .map((note) => note.title);
    const shown = titles.slice(0, 3).join('; ') + (titles.length > 3 ? `; and ${titles.length - 3} more` : '');
    if (!safeSend({ type: 'fix-quality-notes', noteIds })) return;
    setMessages(prev => [...prev, { id: `user-${Date.now()}`, role: 'user', content: `Please fix: ${shown}`, timestamp: new Date().toISOString() }]);
    setQualityNotes(null);
    setBuildCompleted(false);
    setBuildOutcome(null);
    setStopCause(null);
    setStopMessage(null);
    setPreviewReadyEarly(false);
    setQualityPass(null);
    setIsGenerating(true);
    setProgressSteps([]);
    setBuildLog([]);
    setToolExecutions([]);
    resetTasks();
    setCurrentProgressStep(t('advanced.progress.fixingPreviewErrors'));
    currentResponse.current = '';
    dispatchMachine({ type: 'BUILD_STARTED', at: Date.now() });
  }, [
    qualityNotes, easyBuildActive, safeSend, setMessages, setQualityNotes,
    setBuildCompleted, setBuildOutcome, setStopCause, setStopMessage, setPreviewReadyEarly, setQualityPass, setIsGenerating,
    setProgressSteps, setBuildLog, setToolExecutions, resetTasks,
    setCurrentProgressStep, currentResponse, t,
  ]);

  const handleDismissQualityNotes = useCallback(() => {
    setQualityNotes(null);
    queueSend({ type: 'dismiss-quality-notes' });
  }, [setQualityNotes, queueSend]);

  // ─── Download ZIP ─────────────────────────────────────────────
  const handleDownload = useCallback(async () => {
    if (!projectId) return;
    try {
      const response = await requestProjectExport(projectId, () => {
        setAuthModalReason('download-requires-auth');
        setShowAuthModal(true);
      });
      if (!response) return;
      if (response.status === 403) {
        // The gates behind this route word their own refusals — "never signed
        // in" and "you've used your free first build" are different problems
        // with different fixes. Prefer the server's sentence over a generic
        // one, and fall back only when it doesn't send one.
        const detail = await response.json().catch(() => null);
        const message = typeof detail?.message === 'string' ? detail.message : null;
        throw new Error(message || t('notifications.downloadSignInRequired'));
      }
      if (!response.ok) throw new Error(`Export failed (${response.status})`);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${appName || 'project'}.zip`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      notifications.show({ title: t('notifications.exportStartedTitle'), message: t('notifications.exportStartedMessage'), color: 'teal' });
    } catch (error) {
      notifications.show({
        title: t('notifications.downloadFailedTitle'),
        message: error instanceof Error ? error.message : t('notifications.downloadFailedMessage'),
        color: 'red',
      });
    }
  }, [projectId, appName, t, setAuthModalReason, setShowAuthModal]);

  // ─── Advanced drawer (files, logs, history, settings) ─────────
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advancedTab, setAdvancedTab] = useState<AdvancedDrawerTab>('preview');
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const [fileFocusRequest, setFileFocusRequest] = useState<{ path: string; revision: number }>();
  const openActivityFile = useCallback((path: string) => {
    setFileFocusRequest(previous => ({ path, revision: (previous?.revision ?? 0) + 1 }));
    setAdvancedTab('files');
    setAdvancedOpen(true);
  }, []);
  const openAdvanced = useCallback((tab?: AdvancedDrawerTab) => {
    setAdvancedTab(tab ?? 'files');
    setAdvancedOpen(true);
  }, []);
  const closeAdvanced = useCallback(() => setAdvancedOpen(false), []);

  // ─── Preserved attempt (failed follow-up kept on a branch) ────
  // "Show what changed" asks for the diff and opens it in the drawer's
  // history view when it arrives; "Keep my change anyway" restores it.
  const [requestedDiffRef, setRequestedDiffRef] = useState<string | null>(null);
  const handleShowAttemptDiff = useCallback((ref: string) => {
    if (attemptDiff?.ref === ref) {
      openAdvanced('history');
      return;
    }
    if (attemptActionRef.current) return;
    attemptActionRef.current = 'diff';
    if (!safeSend({ type: 'attempt-diff', ref })) {
      attemptActionRef.current = null;
      return;
    }
    setRequestedDiffRef(ref);
  }, [attemptDiff, attemptActionRef, openAdvanced, safeSend]);
  useEffect(() => {
    if (!attemptDiff || attemptDiff.ref !== requestedDiffRef) return;
    setRequestedDiffRef(null);
    openAdvanced('history');
  }, [attemptDiff, requestedDiffRef, openAdvanced]);
  const handleKeepAttempt = useCallback((ref: string) => {
    if (attemptActionRef.current === 'restore') return;
    attemptActionRef.current = 'restore';
    if (!safeSend({ type: 'restore-attempt', ref })) attemptActionRef.current = null;
  }, [attemptActionRef, safeSend]);
  // The drawer hands work back to the prompt bar (edit this file, fix this
  // error): close it so the user lands on the composer with the text filled.
  const prefillFromAdvanced = useCallback((text: string) => {
    setPrompt((prev) => (prev.trim() ? `${prev}\n\n${text}` : text));
    setAdvancedOpen(false);
    setAdvancedTab('preview');
    setComposerFocusRequest((value) => value + 1);
    setTimeout(() => chatInputRef.current?.focus(), 50);
  }, []);

  // ─── Aurora palette — brand blue/cyan/violet ───────────────────
  const auroraColors = isDark
    ? ['#3b82f6', '#06b6d4', '#8b5cf6']
    : ['rgba(59,130,246,0.3)', 'rgba(6,182,212,0.2)', 'rgba(139,92,246,0.2)'];

  const aurBrightness = surfaceIsBuilding ? 0.08 : isDark ? 0.18 : 0.12;
  const showStoppedState = easySurface === 'idle' && shouldTerminateEasyBuild(buildOutcome);

  // ─── Render ───────────────────────────────────────────────────
  return (
    <div className={`workspace-shell${desktopWorkspace ? ' workspace-shell--desktop' : ''}`} data-workspace-layout={desktopWorkspace ? 'desktop' : 'compact'}>
      {desktopWorkspace && (
        <WorkspaceSidebar
          collapsed={sidebarCollapsed}
          onToggle={handleToggleSidebar}
          onNewChat={handleNewChat}
          backendConnected={connected}
          currentProjectId={projectId}
          currentProjectName={appName}
          isGenerating={surfaceIsBuilding}
          onReconnect={reconnectWs}
        />
      )}
      <DesktopWorkspaceFrame
        desktop={desktopWorkspace}
        focusRequest={composerFocusRequest}
        conversation={<WorkspaceConversation messages={messages} narratorMessages={workspace.buildNarrator.messages} colors={workspaceColors(isDark)} isDark={isDark} />}
        composer={(
          <>
            {qualityNotes && easySurface === 'complete' && <QualityNotesCard notes={qualityNotes} isDark={isDark} isGenerating={easyBuildActive} onFix={handleFixQualityNotes} onDismiss={handleDismissQualityNotes} />}
            <CenteredPromptBar
              ref={chatInputRef}
              value={prompt}
              onChange={setPrompt}
              onSend={easySurface === 'complete' ? handleFollowUp : handleSend}
              placeholder={messages.length ? t('easy.describeChanges') : undefined}
              submitLabel={messages.length ? 'Send' : 'Build'}
              disabled={!connected || easyBuildActive || easySurface === 'restoring' || easySurface === 'restore-failed'}
              isDark={isDark}
              selectedModel={selectedModel}
              onModelChange={(modelId) => {
                setSelectedModel(modelId);
                safeSend({ type: 'set-model', modelId });
              }}
              groupedModelData={groupedModelData}
              modelPricingMap={modelPricingMap}
              modelLabelMap={modelLabelMap}
              onUsePlan={handleUsePlanMarkdown}
            />
          </>
        )}
      >
      <AdvancedDrawer
        presentation={desktopWorkspace ? 'panel' : 'drawer'}
        opened={desktopWorkspace || advancedOpen}
        onClose={closeAdvanced}
        tab={advancedTab}
        onTabChange={setAdvancedTab}
        isDark={isDark}
        onPrefillPrompt={prefillFromAdvanced}
        onKeepAttempt={handleKeepAttempt}
        fileFocusRequest={fileFocusRequest}
      >
    <div
      className="easy-mode-root"
      data-easy-state={easySurface}
      data-build-outcome={buildOutcome || ''}
      data-preview-ready={Boolean(iframeSrc && !previewIsBuilding)}
      data-project-id={projectId || ''}
      data-selected-model={selectedModel || currentModel || ''}
      data-message-count={messages.length}
      data-user-message-count={messages.filter(message => message.role === 'user').length}
      style={{
        backgroundColor: isDark ? (desktopWorkspace ? '#101114' : '#060010') : '#f4f6fb',
        color: isDark ? '#fff' : '#000',
      }}
    >
      {/* Sidebar overlay — slides in from left with translucent backdrop */}
      {!desktopWorkspace && <div
        className="easy-sidebar-overlay"
        onMouseEnter={handleSidebarEnter}
        onMouseLeave={handleSidebarLeave}
        style={{
          position: 'fixed',
          left: 0,
          top: 0,
          height: '100vh',
          zIndex: 100,
          transform: sidebarVisible ? 'translateX(0)' : 'translateX(-100%)',
          transition: 'transform 0.2s ease',
          pointerEvents: sidebarVisible ? 'auto' : 'none',
        }}
      >
        <WorkspaceSidebar
          className="easy-sidebar-glass"
          collapsed={sidebarCollapsed}
          onToggle={handleToggleSidebar}
          onNewChat={handleNewChat}
          backendConnected={connected}
          currentProjectId={projectId}
          currentProjectName={appName}
          isGenerating={surfaceIsBuilding}
          onReconnect={reconnectWs}
          retryCount={websocket.retryCount}
          autoReconnectPaused={websocket.autoReconnectPaused}
        />
      </div>}
      <SearchSpotlight
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={handleToggleSidebar}
        onNewChat={handleNewChat}
      />

      {/* Easy Mode receives the same credit_limit / 401 signals as the full
          workspace but never mounted the modals that act on them (T1.1). */}
      <CreditBlockedModal
        opened={showCreditBlockedModal}
        onClose={() => setShowCreditBlockedModal(false)}
        reason={creditBlockedReason}
      />
      <AuthModal opened={showAuthModal} reason={authModalReason} onClose={() => setShowAuthModal(false)} />
      <PublishGalleryModal
        opened={publishModalOpen}
        onClose={() => setPublishModalOpen(false)}
        title={publishTitle}
        onTitleChange={setPublishTitle}
        description={publishDescription}
        onDescriptionChange={setPublishDescription}
        publishing={isPublishing}
        onConfirm={() => { void handlePublish(); }}
      />

      {/* Mobile burger — opens a drawer with the sidebar. Hidden on sm+. */}
      <Burger
        opened={mobileDrawerOpen}
        onClick={toggleMobileDrawer}
        hiddenFrom="sm"
        size="sm"
        color={isDark ? 'rgba(255,255,255,0.75)' : 'rgba(0,0,0,0.7)'}
        aria-label={t('easy.openMenu')}
        style={{ position: 'fixed', top: 14, left: 16, zIndex: 110 }}
      />

      <Drawer
        opened={mobileDrawerOpen}
        onClose={closeMobileDrawer}
        size={300}
        padding={0}
        withCloseButton
        hiddenFrom="sm"
        zIndex={1000000}
        styles={{
          content: { backgroundColor: isDark ? '#060010' : '#f4f6fb' },
          header: {
            backgroundColor: isDark ? 'rgba(6,0,16,0.92)' : 'rgba(244,246,251,0.92)',
            borderBottom: isDark ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(0,0,0,0.08)',
            minHeight: 42,
          },
          body: { padding: 0, height: 'calc(100% - 42px)', display: 'flex', flexDirection: 'column' },
        }}
      >
        <style>{`
          .easy-mobile-drawer-sidebar {
            width: 100% !important;
            min-width: 0 !important;
            height: auto !important;
            flex: 1 1 auto !important;
            background-color: transparent !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
            border-right: 0 !important;
          }
          .easy-mobile-drawer-sidebar button[aria-label*="ollapse"],
          .easy-mobile-drawer-sidebar button[aria-label*="xpand"] {
            display: none !important;
          }
        `}</style>
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <WorkspaceSidebar
            className="easy-mobile-drawer-sidebar"
            collapsed={false}
            onToggle={closeMobileDrawer}
            onNewChat={() => { closeMobileDrawer(); handleNewChat(); }}
            backendConnected={connected}
            currentProjectId={projectId}
            currentProjectName={appName}
            isGenerating={surfaceIsBuilding}
            onReconnect={reconnectWs}
            retryCount={websocket.retryCount}
            autoReconnectPaused={websocket.autoReconnectPaused}
          />
        </div>
      </Drawer>

      {/* Background */}
      {!desktopWorkspace && <Aurora
        colorStops={auroraColors}
        brightness={aurBrightness}
        blend={0.7}
        speed={0.4}
      />}

      {desktopWorkspace && easySurface === 'idle' && !showStoppedState && (
        <div className="workspace-preview-empty" data-testid="desktop-preview-empty">
          <IconDeviceDesktop size={32} stroke={1.25} />
          <strong>Preview</strong>
          <span>No preview yet</span>
        </div>
      )}

      {/* ═════════════════ STOPPED STATE ═════════════════ */}
      {showStoppedState && (
        <div
          style={{
            position: 'relative',
            zIndex: 5,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
            padding: '0 24px',
            maxWidth: 640,
            width: '100%',
          }}
        >
          <AnimatedContent direction="up" distance={18} blur duration={0.45} style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
            <BuildFailurePanel
              outcome={buildOutcome}
              stopCause={stopCause}
              stopMessage={stopMessage}
              buildLog={buildLog}
              isDark={isDark}
              onRetry={retryPrompt ? () => handleSend(retryPrompt) : undefined}
              retryDisabled={!connected}
              runningBuildHref={stopActionHref}
              onEditPrompt={focusPrompt}
              onSignIn={openFailureSignIn}
            />
          </AnimatedContent>
          {!desktopWorkspace && <AnimatedContent direction="up" distance={12} delay={0.2}>
            <CenteredPromptBar
              ref={chatInputRef}
              value={prompt}
              onChange={setPrompt}
              onSend={handleSend}
              placeholder={t('easy.describeNext')}
              disabled={!connected}
              isDark={isDark}
              selectedModel={selectedModel}
              onModelChange={(modelId) => {
                setSelectedModel(modelId);
                if (ws && ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'set-model', modelId }));
                }
              }}
              groupedModelData={groupedModelData}
              modelPricingMap={modelPricingMap}
              modelLabelMap={modelLabelMap}
              onUsePlan={handleUsePlanMarkdown}
            />
          </AnimatedContent>}
        </div>
      )}

      {/* ═════════════════ RESTORING STATE ═════════════════ */}
      {easySurface === 'restoring' && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'relative',
            zIndex: 5,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            padding: '0 24px',
            textAlign: 'center',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              animation: 'easy-orb-pulse 1.5s ease-in-out infinite',
              color: '#3b82f6',
              fontSize: 18,
              lineHeight: 1,
            }}
          >
            ●
          </span>
          <Text fw={700} size="sm">Restoring your workspace</Text>
          <Text size="xs" c="dimmed">Reconnecting to your latest preview.</Text>
        </div>
      )}

      {/* ═════════════════ RESTORE FAILED ═════════════════ */}
      {easySurface === 'restore-failed' && (
        <div
          role="alert"
          data-testid="easy-restore-failed"
          style={{
            position: 'relative',
            zIndex: 5,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            padding: '0 24px',
            textAlign: 'center',
          }}
        >
          <Text fw={700} size="sm">We couldn't restore this workspace</Text>
          <Text size="xs" c="dimmed" maw={360}>
            The preview didn't reconnect. Your project files are safe — reload to try again, or open them in Advanced.
          </Text>
          <Group gap="xs" mt={6}>
            <Button size="xs" onClick={retryRestore}>Reload</Button>
            <Button size="xs" variant="light" onClick={() => openAdvanced('files')}>Open files</Button>
          </Group>
        </div>
      )}

      {/* ═════════════════ IDLE STATE ═════════════════ */}
      {!desktopWorkspace && !showStoppedState && easySurface === 'idle' && (
        <>
          <div
            style={{
              position: 'relative',
              zIndex: 5,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 16,
              padding: '0 24px',
            }}
          >
            {/* Brand logo — favicon "C" + "odebase" */}
            <AnimatedContent direction="up" distance={24} blur duration={0.6}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 0,
                marginBottom: 8,
              }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/favicon.svg"
                  alt=""
                  width={28}
                  height={28}
                  style={{
                    filter: isDark ? 'none' : 'invert(1)',
                  }}
                />
                <span style={{
                  fontSize: 22,
                  fontWeight: 600,
                  letterSpacing: '-0.02em',
                  color: isDark ? 'rgba(255,255,255,0.99)' : 'rgba(0,0,0,0.9)',
                  position: 'relative',
                  marginLeft: -4,
                  marginTop: 5,
                }}>
                  odebase
                </span>
              </div>
            </AnimatedContent>

            {/* Hero headline — rotates on mount */}
            <AnimatedContent direction="up" distance={16} blur duration={0.8} delay={0.15}>
              <BlurText
                text={headline}
                delay={50}
                style={{
                  fontSize: 'clamp(1.6rem, 4.5vw, 2.6rem)',
                  fontWeight: 700,
                  letterSpacing: '-0.03em',
                  lineHeight: 1.15,
                  textAlign: 'center',
                  color: isDark ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.9)',
                }}
              />
            </AnimatedContent>

            {/* Subtitle */}
            <AnimatedContent direction="up" distance={12} delay={0.25} blur>
              <Text
                size="xs"
                ta="center"
                style={{
                  color: isDark ? 'rgba(255,255,255,0.62)' : 'rgba(0,0,0,0.58)',
                  maxWidth: 360,
                  lineHeight: 1.5,
                }}
              >
                {baseMode ? 'Pick a Base app, describe it, and ship it onchain.' : t('easy.subtitle')}
              </Text>
            </AnimatedContent>

            {/* Centered prompt bar */}
            <AnimatedContent direction="up" distance={12} delay={0.5}>
              <CenteredPromptBar
                ref={chatInputRef}
                value={prompt}
                onChange={setPrompt}
                onSend={handleSend}
                placeholder={baseMode ? `Describe your ${baseApp?.label ?? 'Base'} app…` : undefined}
                disabled={!connected}
                isDark={isDark}
                selectedModel={selectedModel}
                onModelChange={(modelId) => {
                  setSelectedModel(modelId);
                  if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'set-model', modelId }));
                  }
                }}
                groupedModelData={groupedModelData}
                modelPricingMap={modelPricingMap}
                modelLabelMap={modelLabelMap}
                onUsePlan={handleUsePlanMarkdown}
              />
            </AnimatedContent>

            {/* Suggestion chips */}
            <AnimatedContent direction="up" distance={10} delay={0.7}>
              <div className="easy-suggestions">
                {suggestions.map((s) => (
                  <button
                    key={s.prompt}
                    className={`easy-chip${isDark ? '' : ' easy-chip--light'}`}
                    onClick={() => { setPrompt(s.prompt); chatInputRef.current?.focus(); }}
                    title={s.prompt}
                    type="button"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </AnimatedContent>
          </div>
        </>
      )}

      {/* ═════════════════ BUILDING STATE ═════════════════ */}
      {surfaceIsBuilding && !liveDraftVisible && (
        <>
          {/* ── Main build view: progress orb + live task checklist ── */}
          {/* Pinned to the TOP (not vertically centered) so the column doesn't
              jerk upward each time a task row pops into the list below. */}
          <div
            style={{
              position: desktopWorkspace ? 'absolute' : 'fixed',
              inset: 0,
              zIndex: 5,
              display: 'flex',
              flexDirection: 'column',
              alignItems: desktopWorkspace ? 'stretch' : 'center',
              justifyContent: 'flex-start',
              gap: desktopWorkspace ? 0 : 20,
              padding: desktopWorkspace ? 0 : 'clamp(32px, 7vh, 88px) 16px 24px',
              overflowY: 'auto',
              // Let the details overlay take pointer events when it's open.
              pointerEvents: !desktopWorkspace && showBuildDetails ? 'none' : 'auto',
            }}
          >
            {awaitingUser ? (
              <div className="easy-enter" style={{ flexShrink: 0, width: 'min(560px, 94vw)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }} data-testid="easy-decision">
                {decisions.openQuestion ? (
                  <>
                    <Text component="h1" style={{ color: isDark ? 'rgba(255,255,255,0.96)' : 'rgba(0,0,0,0.88)', fontSize: 22, fontWeight: 750, lineHeight: 1.2, textAlign: 'center' }}>
                      A quick question first
                    </Text>
                    <div style={{ width: '100%' }}>
                      <InteractiveQuestionsCard
                        context={decisions.openQuestion.data?.context || ''}
                        questions={decisions.openQuestion.data.questions!}
                        onSubmit={(answers) => decisions.submitAnswers(answers, decisions.openQuestion!.data, decisions.openQuestion!.adaptive)}
                        isDark={isDark}
                        canFinish={decisions.openQuestion.canFinish}
                        onSkip={decisions.openQuestion.adaptive ? decisions.skipQuestions : undefined}
                        canGoBack={(decisions.openQuestion.questionNumber ?? 0) > 1}
                        onBack={decisions.previousQuestion}
                        questionNumber={decisions.openQuestion.questionNumber}
                        initialAnswers={decisions.openQuestion.answers}
                      />
                    </div>
                  </>
                ) : (
                  <EasyPlanCard
                    planMarkdown={planMarkdown!}
                    isDark={isDark}
                    busy={isGenerating}
                    onApprove={() => { if (decisions.approvePlan()) dispatchMachine({ type: 'BUILD_PROGRESS', at: Date.now() }); }}
                    onRevise={(feedback) => decisions.requestPlanRevision(feedback)}
                  />
                )}
              </div>
            ) : desktopWorkspace ? (
              <div data-testid="desktop-live-build" style={{ flex: 1, minHeight: 0, position: 'relative' }}>
                <LiveBuildingView
                  colors={workspaceColors(isDark)}
                  currentProgressStep={liveBuildAction || currentProgressStep}
                  buildLog={buildLog}
                  planLoading={planLoading}
                  tasks={buildTasks.tasks}
                  activeTask={buildTasks.activeTask}
                  isDark={isDark}
                  previewErrors={previewErrors}
                  isGenerating={surfaceIsBuilding}
                  buildCompleted={buildCompleted}
                  buildOutcome={buildOutcome}
                  stopMessage={stopMessage}
                  creditsSpent={buildState.buildCreditsSpent}
                  projectFileCount={files.length}
                  toolExecutions={toolExecutions}
                  onOpenFile={openActivityFile}
                />
              </div>
            ) : (
              <>
                <div
                  className="easy-enter"
                  style={{
                    flexShrink: 0,
                    width: 'min(440px, 92vw)',
                    textAlign: 'center',
                  }}
                >
                  <Text
                    component="h1"
                    style={{
                      color: isDark ? 'rgba(255,255,255,0.96)' : 'rgba(0,0,0,0.88)',
                      fontSize: 22,
                      fontWeight: 750,
                      lineHeight: 1.2,
                    }}
                  >
                    {previewReadyEarly ? 'Your app is ready' : 'Building your app'}
                  </Text>
                  <Text
                    size="sm"
                    mt={6}
                    style={{
                      color: isDark ? 'rgba(255,255,255,0.52)' : 'rgba(0,0,0,0.50)',
                    }}
                  >
                    {previewReadyEarly
                      ? 'Still polishing — the preview is ready to use.'
                      : 'Follow the work here or take an arcade break.'}
                  </Text>
                </div>

                {/* Android-style charging orb */}
                <div className="easy-enter" style={{ flexShrink: 0 }}>
                  <ProgressOrb
                    stepCount={progressSteps.length}
                    buildStartedAt={machine.buildStartedAt || undefined}
                    buildAlive={machine.buildAlive}
                    progressLabel={displayTasks.length > 0
                      ? `${displayTasks.filter(task => task.done).length}/${displayTasks.length}`
                      : null}
                    isDark={isDark}
                    expanded={showBuildDetails}
                    onToggle={() => setShowBuildDetails(v => !v)}
                  />
                </div>

                {/* Live status — friendly current action ("✏️ Writing App.tsx") or
                    a warm thinking verb between steps, plus elapsed time. */}
                <div className="easy-enter" style={{ width: 'min(360px, 90%)' }}>
                  <LiveStatusLine
                    active={surfaceIsBuilding}
                    startedAt={machine.buildStartedAt || null}
                    currentAction={liveBuildAction || polishingStep}
                    glyph={liveBuildGlyph}
                    isDark={isDark}
                    accent={isDark ? '#818cf8' : '#6366f1'}
                  />
                </div>

                {/* Live task checklist — the AI's tasks, checked off as done */}
                {displayTasks.length > 0 && (
                  <div className="easy-tasklist" id="easy-tasklist">
                    {displayTasks.map((task) => (
                      <div
                        key={task.id}
                        className={`easy-task-row${task.active ? ' easy-task-row--active' : ''}`}
                      >
                        <span
                          className="easy-task-mark"
                          style={
                            task.done
                              ? { background: 'rgba(34,197,94,0.18)', color: '#22c55e' }
                              : task.active
                              ? { background: 'transparent' }
                              : {
                                  background: 'transparent',
                                  border: isDark ? '1.5px solid rgba(255,255,255,0.25)' : '1.5px solid rgba(0,0,0,0.2)',
                                  color: 'transparent',
                                }
                          }
                        >
                          {task.done ? '✓' : task.active ? <span className="easy-task-spinner" /> : ''}
                        </span>
                        <span
                          className="easy-task-text"
                          style={{
                            color: task.done
                              ? (isDark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)')
                              : task.active
                              ? (isDark ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.85)')
                              : (isDark ? 'rgba(255,255,255,0.7)' : 'rgba(0,0,0,0.6)'),
                            fontWeight: task.active ? 600 : 400,
                            textDecoration: task.done ? 'line-through' : 'none',
                          }}
                        >
                          {task.label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {surfaceIsBuilding && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                {iframeSrc && (
                  <button
                    type="button"
                    aria-label="Show current preview while checks run"
                    onClick={() => setShowBuildActivity(false)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                      border: isDark ? '1px solid rgba(52,211,153,0.34)' : '1px solid rgba(5,150,105,0.28)',
                      background: isDark ? 'rgba(5,150,105,0.14)' : 'rgba(255,255,255,0.84)',
                      color: isDark ? '#a7f3d0' : '#047857',
                      borderRadius: 7,
                      padding: '8px 12px',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <IconDeviceDesktop size={15} />
                    Current preview
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDebugProtocolOpen(true)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 7,
                    border: isDark ? '1px solid rgba(96,165,250,0.34)' : '1px solid rgba(37,99,235,0.24)',
                    background: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(255,255,255,0.84)',
                    color: isDark ? '#bfdbfe' : '#1d4ed8',
                    borderRadius: 7,
                    padding: '8px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    pointerEvents: 'auto',
                  }}
                >
                  <IconDeviceGamepad2 size={15} />
                  Play while it builds
                </button>
                <button
                  type="button"
                  onClick={handleStopBuild}
                  style={{
                    border: isDark ? '1px solid rgba(255,255,255,0.18)' : '1px solid rgba(0,0,0,0.12)',
                    background: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.72)',
                    color: isDark ? 'rgba(255,255,255,0.78)' : 'rgba(0,0,0,0.64)',
                    borderRadius: 7,
                    padding: '8px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    pointerEvents: 'auto',
                  }}
                >
                  Stop build
                </button>
              </div>
            )}

            {/* One-time offer: notify me when this build finishes */}
            {notifyPref === undefined && userId && (
              <div
                className="easy-enter"
                style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
                  padding: '14px 18px', borderRadius: 14, maxWidth: 320,
                  background: isDark ? 'rgba(59,130,246,0.08)' : 'rgba(37,99,235,0.06)',
                  border: isDark ? '1px solid rgba(59,130,246,0.18)' : '1px solid rgba(37,99,235,0.15)',
                }}
              >
                <span style={{ fontSize: 13.5, fontWeight: 500, textAlign: 'center', color: isDark ? 'rgba(255,255,255,0.8)' : 'rgba(0,0,0,0.75)' }}>
                  Want a heads-up when it&apos;s ready? You can leave this page.
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => answerNotify(true)}
                    disabled={notifySaving}
                    style={{
                      padding: '7px 16px', borderRadius: 999, border: 'none', cursor: 'pointer',
                      fontSize: 13, fontWeight: 600, color: '#fff',
                      background: 'linear-gradient(135deg,#3b82f6,#8b5cf6)',
                    }}
                  >
                    Notify me
                  </button>
                  <button
                    onClick={() => answerNotify(false)}
                    disabled={notifySaving}
                    style={{
                      padding: '7px 16px', borderRadius: 999, cursor: 'pointer', fontSize: 13, fontWeight: 500,
                      border: isDark ? '1px solid rgba(255,255,255,0.14)' : '1px solid rgba(0,0,0,0.14)',
                      background: 'transparent', color: isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.5)',
                    }}
                  >
                    No thanks
                  </button>
                </div>
              </div>
            )}

            {/* Details — opens the full activity feed (ack messages) */}
            <button
              className={`easy-details-btn${isDark ? '' : ' easy-details-btn--light'}`}
              onClick={() => desktopWorkspace ? openAdvanced('logs') : setShowBuildDetails(true)}
            >
              {t('easy.viewDetails')}
              {displayTasks.length > 0 && (
                <span>
                  · {displayTasks.filter(task => task.done).length}/{displayTasks.length}
                </span>
              )}
            </button>
          </div>

          {/* ── Details overlay: full activity feed (ack messages) ── */}
          <div
            style={{
              position: 'fixed',
              top: 24,
              left: sidebarVisible ? 72 : 24,
              right: 24,
              bottom: 24,
              zIndex: 6,
              borderRadius: 20,
              overflow: 'hidden',
              background: isDark
                ? 'rgba(8, 4, 24, 0.78)'
                : 'rgba(240, 244, 255, 0.82)',
              backdropFilter: 'blur(32px) saturate(1.8)',
              WebkitBackdropFilter: 'blur(32px) saturate(1.8)',
              border: isDark
                ? '1px solid rgba(255,255,255,0.10)'
                : '1px solid rgba(0,0,0,0.07)',
              boxShadow: isDark
                ? '0 24px 64px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.08), inset 0 -1px 0 rgba(255,255,255,0.03)'
                : '0 24px 64px rgba(0,0,0,0.12), inset 0 1px 0 rgba(255,255,255,0.8)',
              opacity: !desktopWorkspace && showBuildDetails ? 1 : 0,
              transform: showBuildDetails ? 'scale(1)' : 'scale(0.94)',
              transformOrigin: 'center center',
              transition: 'opacity 0.3s ease, transform 0.3s cubic-bezier(0.34, 1.2, 0.64, 1), left 0.2s ease',
              pointerEvents: !desktopWorkspace && showBuildDetails ? 'auto' : 'none',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Soft static gradient — replaces the heavy WebGL background */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 0,
                pointerEvents: 'none',
                background: isDark
                  ? 'radial-gradient(ellipse 70% 50% at 50% 0%, rgba(59,130,246,0.10) 0%, transparent 70%)'
                  : 'radial-gradient(ellipse 70% 50% at 50% 0%, rgba(59,130,246,0.06) 0%, transparent 70%)',
              }}
            />
            <div
              id="easy-build-log-panel"
              style={{
                flex: 1,
                position: 'relative',
                zIndex: 1,
                overflowY: 'auto',
                padding: '20px 24px 32px',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                scrollbarWidth: 'thin',
                scrollbarColor: isDark ? 'rgba(255,255,255,0.1) transparent' : 'rgba(0,0,0,0.1) transparent',
              }}
            >
              {/* Header */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 16,
                paddingBottom: 12,
                borderBottom: isDark ? '1px solid rgba(255,255,255,0.06)' : '1px solid rgba(0,0,0,0.06)',
              }}>
                <span style={{
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: '0.1em',
                  textTransform: 'uppercase',
                  color: isDark ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)',
                  fontFamily: 'monospace',
                }}>
                  {t('easy.buildLog')}
                </span>
                <button
                  onClick={() => setShowBuildDetails(false)}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: isDark ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)',
                    fontSize: 13,
                    padding: '2px 6px',
                    borderRadius: 4,
                  }}
                  aria-label={t('easy.closeLog')}
                >
                  ✕
                </button>
              </div>

              {/* Log entries */}
              {buildLog
                .filter(e => e.type !== 'tokens' && !(e.type === 'info' && e.text === 'Done'))
                .map((entry) => {
                  const icons: Record<string, { icon: string; color: string }> = {
                    phase:  { icon: '▶', color: '#f59e0b' },
                    file:   { icon: '+', color: '#22c55e' },
                    error:  { icon: '✕', color: '#ef4444' },
                    info:   { icon: '·', color: isDark ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)' },
                  };
                  const toolEntry = entry.type === 'tool';
                  const taskEntry = entry.type === 'task';
                  const { icon, color } = toolEntry
                    ? { icon: entry.status === 'done' ? '✓' : entry.status === 'running' ? '⚙' : '○',
                        color: entry.status === 'done' ? '#22c55e' : entry.status === 'running' ? '#3b82f6' : isDark ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)' }
                    : taskEntry
                    ? { icon: entry.status === 'done' ? '✓' : '○',
                        color: entry.status === 'done' ? '#22c55e' : isDark ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)' }
                    : (icons[entry.type] ?? { icon: '·', color: isDark ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.3)' });

                  const isPhase = entry.type === 'phase';
                  return (
                    <div
                      key={entry.id}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: isPhase ? '8px 10px' : '3px 10px',
                        borderRadius: isPhase ? 8 : 4,
                        background: isPhase
                          ? (isDark ? 'rgba(245,158,11,0.06)' : 'rgba(245,158,11,0.06)')
                          : 'transparent',
                        marginTop: isPhase ? 8 : 0,
                        marginBottom: isPhase ? 4 : 0,
                      }}
                    >
                      <span style={{
                        fontFamily: 'monospace',
                        fontSize: 11,
                        color,
                        flexShrink: 0,
                        width: 14,
                        textAlign: 'center',
                        lineHeight: '20px',
                      }}>
                        {icon}
                      </span>
                      <span style={{
                        fontFamily: 'monospace',
                        fontSize: 12,
                        lineHeight: '20px',
                        color: isPhase
                          ? (isDark ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.8)')
                          : (isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.55)'),
                        fontWeight: isPhase ? 600 : 400,
                        wordBreak: 'break-word',
                      }}>
                        {entry.text}{entry.repeatCount && entry.repeatCount > 1 ? ` (${entry.repeatCount}x)` : ''}
                      </span>
                    </div>
                  );
                })
              }

              {/* Latest narration (ack message) at the tail of the feed */}
              {latestNarration && (
                <div className="easy-narration" key={latestNarration} style={{ textAlign: 'left', marginTop: 12 }}>
                  {latestNarration}
                </div>
              )}

              {/* Live indicator when no entries yet */}
              {buildLog.filter(e => e.type !== 'tokens').length === 0 && !latestNarration && (
                <div style={{
                  fontFamily: 'monospace',
                  fontSize: 12,
                  color: isDark ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 10px',
                }}>
                  <span style={{ animation: 'easy-orb-pulse 1.5s ease-in-out infinite', display: 'inline-block' }}>●</span>
                  {t('easy.waitingForActivity')}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ═════════════════ LIVE DRAFT / COMPLETE STATE ═══════════ */}
      {(easySurface === 'complete' || liveDraftVisible) && iframeSrc && (
        <div
          style={{
            position: 'relative',
            zIndex: 5,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            width: '100%',
            padding: '8px 16px 12px',
            height: '100vh',
            overflow: 'hidden',
          }}
          className="easy-enter"
        >
          {!liveDraftVisible && buildOutcome === 'rolled-back' && preservedAttempt && (
            <PreservedAttemptCard
              attempt={preservedAttempt}
              isDark={isDark}
              disabled={!connected || easyBuildActive}
              onShowDiff={() => handleShowAttemptDiff(preservedAttempt.ref)}
              onKeep={() => handleKeepAttempt(preservedAttempt.ref)}
            />
          )}
          {!liveDraftVisible && shouldTerminateEasyBuild(buildOutcome) && !(buildOutcome === 'rolled-back' && preservedAttempt) && (
            <BuildFailurePanel
              compact
              outcome={buildOutcome}
              stopCause={stopCause}
              stopMessage={stopMessage}
              buildLog={buildLog}
              isDark={isDark}
              onRetry={retryPrompt ? () => handleFollowUp(retryPrompt) : undefined}
              retryDisabled={!connected || easyBuildActive}
              runningBuildHref={stopActionHref}
              onEditPrompt={focusPrompt}
              onSignIn={openFailureSignIn}
            />
          )}
          {liveDraftVisible ? (
            <div
              data-testid="easy-live-draft-status"
              style={{
                width: 'min(1440px, 94vw)',
                minHeight: 38,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '6px 10px',
                color: isDark ? '#d1fae5' : '#065f46',
                background: isDark ? 'rgba(5,150,105,0.15)' : 'rgba(236,253,245,0.94)',
                border: isDark ? '1px solid rgba(52,211,153,0.32)' : '1px solid rgba(5,150,105,0.26)',
                borderRadius: 8,
                fontSize: 12,
                flexShrink: 0,
              }}
            >
              <span
                role="status"
                aria-live="polite"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}
              >
                <span
                  aria-hidden="true"
                  style={{ width: 7, height: 7, borderRadius: '50%', background: '#10b981', flexShrink: 0 }}
                />
                <strong>{previewReadyEarly ? 'Ready — still polishing' : 'Current preview'}</strong>
                <span
                  data-testid="easy-live-draft-step"
                  style={{ opacity: 0.76, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {polishingStep || currentProgressStep || 'Checks running'}
                </span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setShowBuildActivity(true)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    padding: '5px 7px',
                    borderRadius: 5,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <IconActivity size={14} />
                  Activity
                </button>
                {/* Stopping now would roll the delivered app back with the
                    rest of the turn; once it is ready the pass just finishes. */}
                {!previewReadyEarly && (
                  <button
                    type="button"
                    onClick={handleStopBuild}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      padding: '5px 7px',
                      borderRadius: 5,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Stop
                  </button>
                )}
              </span>
            </div>
          ) : (
            <div
              role="status"
              aria-live="polite"
              data-testid="easy-build-terminal-status"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 7,
                minHeight: 24,
                color: isDark ? '#a7f3d0' : '#047857',
                fontSize: 12,
                lineHeight: 1.2,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: '#10b981',
                  flexShrink: 0,
                }}
              />
              <strong>{getBuildTerminalLabel(buildOutcome, buildCompleted) || t('completionCard.ready')}</strong>
              <span style={{ color: isDark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.48)' }}>
                {appName || t('easy.yourApp')}
              </span>
            </div>
          )}

          {/* Viewport toolbar */}
          <div className="easy-viewport-toolbar">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/favicon.svg" alt="" width={16} height={16} className="easy-viewport-brand" />
            <div className="easy-viewport-toggles">
              {(['mobile', 'tablet', 'desktop'] as const).map((vp) => {
                const Icon = vp === 'mobile' ? IconDeviceMobile : vp === 'tablet' ? IconDeviceTablet : IconDeviceDesktop;
                const title = vp === 'mobile'
                  ? t('easy.toolbar.mobile')
                  : vp === 'tablet'
                    ? t('easy.toolbar.tablet')
                    : t('easy.toolbar.desktop');
                return (
                  <button
                    key={vp}
                    type="button"
                    className={`easy-viewport-btn${previewViewport === vp ? ' active' : ''}`}
                    onClick={() => handlePreviewViewportChange(vp)}
                    title={title}
                  >
                    <Icon size={16} />
                  </button>
                );
              })}
            </div>
            <div className="easy-preview-url-bar">
              <Text size="10px" c="dimmed" style={{ fontFamily: 'monospace' }}>
                {iframeSrc ? new URL(iframeSrc, window.location.origin).pathname : 'localhost'}
              </Text>
            </div>
            {!liveDraftVisible && iframeSrc && (
              <a
                href={iframeSrc}
                target="_blank"
                rel="noopener noreferrer"
                className="easy-viewport-btn"
                title={t('easy.toolbar.openNewTab')}
              >
                <IconExternalLink size={14} />
              </a>
            )}

            {liveDraftVisible && (
              <Tooltip label="Refresh live preview" position="bottom" withArrow openDelay={300}>
                <button
                  type="button"
                  className="easy-viewport-btn"
                  onClick={() => setPreviewRefreshKey(key => key + 1)}
                  aria-label="Refresh live preview"
                >
                  <IconRefresh size={14} />
                </button>
              </Tooltip>
            )}

            {/* Visual editing toolbar */}
            {!liveDraftVisible && (
              <>
                <VisualEditToolbar
                  mode={visualEdit.mode}
                  onModeChange={visualEdit.toggleMode}
                  disabled={isGenerating}
                  commentCount={unresolvedCount}
                  isDark={isDark}
                  zoom={zoomState}
                  variant="easy"
                  enabledModes={EASY_EDIT_MODES}
                />

                {/* Action icons — download, publish, advanced */}
                <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.1)', margin: '0 4px', flexShrink: 0 }} />
                <Tooltip label={t('easy.toolbar.downloadZip')} position="bottom" withArrow openDelay={300}>
                  <button type="button" className="easy-viewport-btn" onClick={handleDownload} title={t('easy.toolbar.download')}>
                    <IconDownload size={14} />
                  </button>
                </Tooltip>
                <DeployButton
                  userId={userId || ''}
                  projectId={projectId || ''}
                  qaReady={Boolean(projectId && iframeSrc && !previewIsBuilding)}
                  baseMode={baseMode}
                />
                {!baseMode && (
                  <Tooltip label={isPublished ? t('easy.toolbar.unpublish') : t('easy.toolbar.publishGallery')} position="bottom" withArrow openDelay={300}>
                    <button
                      type="button"
                      className={`easy-viewport-btn${isPublished ? ' active' : ''}`}
                      onClick={isPublished ? handleUnpublish : requestPublish}
                      disabled={isPublishing}
                      title={isPublished ? t('easy.toolbar.published') : t('easy.toolbar.publish')}
                    >
                      <IconWorld size={14} />
                    </button>
                  </Tooltip>
                )}
                <Tooltip label={t('easy.toolbar.advancedTools')} position="bottom" withArrow openDelay={300}>
                  <button
                    type="button"
                    className={`easy-viewport-btn${advancedOpen ? ' active' : ''}`}
                    onClick={() => openAdvanced()}
                    aria-label={t('easy.toolbar.advanced')}
                    data-testid="advanced-drawer-toggle"
                  >
                    <IconAdjustmentsHorizontal size={14} />
                  </button>
                </Tooltip>
              </>
            )}
          </div>

          {/* Preview frame */}
          <div
            className={`easy-preview-frame easy-preview-${previewViewport}${!liveDraftVisible && visualEdit.mode !== 'none' ? ' preview-edit-frame' : ''}`}
            style={{
              position: 'relative',
              ...(!liveDraftVisible ? zoomState.containerStyle : {}),
              // This element *is* the sized frame — .easy-preview-{mobile,tablet,
              // desktop} set its width. The zoom hook hands back width/height
              // 100% for the advanced-mode wrapper, and inline styles beat class
              // rules, so leaving them in pinned every viewport to full width.
              width: undefined,
              height: undefined,
            }}
            onWheel={!liveDraftVisible && visualEdit.mode === 'zoom' ? zoomState.onWheel : undefined}
            onPointerDown={!liveDraftVisible && visualEdit.mode === 'zoom' ? zoomState.onPointerDown : undefined}
            onPointerMove={!liveDraftVisible && visualEdit.mode === 'zoom' ? zoomState.onPointerMove : undefined}
            onPointerUp={!liveDraftVisible && visualEdit.mode === 'zoom' ? zoomState.onPointerUp : undefined}
          >
            <div style={{ width: '100%', height: '100%', ...(!liveDraftVisible ? zoomState.innerStyle : {}) }}>
              {iframeSrc && (!liveDraftVisible || livePreviewStartupReady) ? (
                <iframe
                  className="easy-preview-iframe"
                  src={iframeSrc}
                  key={previewRefreshKey}
                  title={t('easy.toolbar.appPreview')}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
                  allow="fullscreen; gamepad; autoplay"
                  /* An overlay only receives the pointer if the iframe stops
                     swallowing it first — otherwise the app under it reacts
                     instead of the tool. */
                  style={{ pointerEvents: !liveDraftVisible && annotatingPreview ? 'none' : undefined }}
                />
              ) : liveDraftVisible && livePreviewStartupFailed ? (
                <div
                  role="alert"
                  data-testid="easy-preview-start-failed"
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                    padding: 16,
                    textAlign: 'center',
                    color: isDark ? 'rgba(255,255,255,0.72)' : 'rgba(15,23,42,0.72)',
                    background: isDark ? 'rgba(15,23,42,0.72)' : 'rgba(248,250,252,0.92)',
                    fontSize: 13,
                  }}
                >
                  <strong style={{ fontWeight: 650 }}>The preview didn&apos;t start</strong>
                  <span>Your build keeps running. Try loading the preview again.</span>
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconRefresh size={14} />}
                    data-testid="easy-preview-start-retry"
                    onClick={() => setPreviewStartupAttempt((attempt) => attempt + 1)}
                  >
                    Retry
                  </Button>
                </div>
              ) : liveDraftVisible ? (
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="easy-preview-starting"
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'grid',
                    placeItems: 'center',
                    color: isDark ? 'rgba(255,255,255,0.62)' : 'rgba(15,23,42,0.62)',
                    background: isDark ? 'rgba(15,23,42,0.72)' : 'rgba(248,250,252,0.92)',
                    fontSize: 13,
                    fontWeight: 650,
                  }}
                >
                  Starting preview…
                </div>
              ) : null}
            </div>

            {showFirstBuildOverlay && (
              <FirstBuildOverlay
                startedAt={machine.buildStartedAt || null}
                buildAlive={machine.buildAlive}
                stepCount={progressSteps.length}
                currentAction={liveBuildAction}
                glyph={liveBuildGlyph}
                isDark={isDark}
                onShowActivity={() => setShowBuildActivity(true)}
              />
            )}

            {liveDraftVisible && liveRootPreviewPending && (
              <div
                role="status"
                aria-live="polite"
                data-testid="easy-preview-updating"
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 2,
                  display: 'grid',
                  placeItems: 'center',
                  pointerEvents: 'none',
                  color: isDark ? 'rgba(255,255,255,0.72)' : 'rgba(15,23,42,0.72)',
                  background: isDark ? 'rgb(15,23,42)' : 'rgb(248,250,252)',
                  fontSize: 13,
                  fontWeight: 650,
                }}
              >
                Updating preview…
              </div>
            )}

            <CommentOverlay
              active={!liveDraftVisible && visualEdit.mode === 'comment'}
              comments={comments}
              onAdd={addComment}
              onUpdate={updateComment}
              onDelete={deleteComment}
              onResolve={resolveComment}
              isDark={isDark}
            />
            <DrawOverlay
              active={!liveDraftVisible && visualEdit.mode === 'draw'}
              strokes={drawState.strokes}
              currentStrokeGetter={drawState.getCurrentStroke}
              tool={drawState.tool}
              color={drawState.color}
              strokeWidth={drawState.strokeWidth}
              isDrawing={drawState.isDrawing}
              onToolChange={drawState.setTool}
              onColorChange={drawState.setColor}
              onStartStroke={drawState.startStroke}
              onAddPoint={drawState.addPoint}
              onEndStroke={drawState.endStroke}
              onUndo={drawState.undo}
              onClear={drawState.clearAll}
              isDark={isDark}
            />
          </div>

          {/* Action buttons moved to viewport toolbar */}

          {/* Follow-up bar — inside the flex column so it doesn't overlap */}
          {!desktopWorkspace && !liveDraftVisible && (
            <div style={{ width: '100%', display: 'flex', justifyContent: 'center', flexShrink: 0 }}>
              <div style={{ width: 'min(640px, 92vw)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {qualityNotes && easySurface === 'complete' && (
                  <QualityNotesCard
                    notes={qualityNotes}
                    isDark={isDark}
                    isGenerating={easyBuildActive}
                    onFix={handleFixQualityNotes}
                    onDismiss={handleDismissQualityNotes}
                  />
                )}
                <CenteredPromptBar
                  value={prompt}
                  onChange={setPrompt}
                  onSend={handleFollowUp}
                  placeholder={shouldTerminateEasyBuild(buildOutcome) ? t('easy.describeNext') : t('easy.describeChanges')}
                  disabled={!connected || easyBuildActive}
                  isDark={isDark}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Connection status indicator */}
      {!connected && (
        <div
          role="status"
          aria-live="polite"
          data-testid="workspace-connection-status"
          style={{
            position: 'absolute',
            bottom: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 30,
            width: 'max-content',
            maxWidth: 'calc(100vw - 32px)',
            background: isDark ? 'rgba(30,20,15,0.9)' : 'rgba(255,255,255,0.9)',
            backdropFilter: 'blur(12px)',
            borderRadius: 10,
            padding: '8px 16px',
            border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
          }}
        >
          <Text size="xs" c="dimmed" ta="center" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
            {everConnected ? t('easy.connectionLost') : t('easy.connecting')}
          </Text>
        </div>
      )}

      <DebugProtocolOverlay
        opened={debugProtocolOpen}
        onClose={() => setDebugProtocolOpen(false)}
        currentProgressStep={currentProgressStep}
        isGenerating={isGenerating}
        buildFinished={buildCompleted || buildOutcome !== null}
        buildSucceeded={buildOutcome === 'success' && previewErrors.length === 0}
        isDark={isDark}
      />

      {/* The preview toolbar carries the Advanced button once a preview is
          up; every other surface gets it pinned top-right. */}
      {!desktopWorkspace && !(easySurface === 'complete' && iframeSrc && !liveDraftVisible) && (
        <Tooltip label={t('easy.toolbar.advancedTools')} position="left" withArrow openDelay={300}>
          <button
            type="button"
            className={`easy-viewport-btn easy-advanced-fab${advancedOpen ? ' active' : ''}`}
            onClick={() => openAdvanced()}
            aria-label={t('easy.toolbar.advanced')}
            data-testid="advanced-drawer-toggle"
          >
            <IconAdjustmentsHorizontal size={16} />
          </button>
        </Tooltip>
      )}

    </div>
      </AdvancedDrawer>
      </DesktopWorkspaceFrame>
    </div>
  );
}
