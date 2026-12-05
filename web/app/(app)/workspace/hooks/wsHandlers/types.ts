import type { Message, FileInfo, ToolExecution, BuildLogEntry, BuildOutcome, QualityNotes, QualityPassState, SteeringItem, PreservedAttempt, AttemptDiff, AttemptAction } from '../../types';
import type { AuthModalReason } from '@/components/auth/AuthModal';
import type { PreviewError, WsPreviewState } from '../usePreview';
import type { CreditBalance } from '../useUserProfile';

/**
 * Generic WebSocket payload envelope shared across all handler modules.
 *
 * The backend protocol currently sends ad-hoc shapes per event type. Until
 * every event is migrated to a discriminated union, handlers accept this
 * index-signature record and cast properties at the access site. Narrowing
 * to a discriminated union is tracked as follow-up work; this alias makes
 * the intentional loose typing explicit and lets us remove the blanket
 * file-scope `eslint-disable @typescript-eslint/no-explicit-any` headers.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WsPayload = Record<string, any>;

export interface WsHandlerContext {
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
  /** Where the failure panel's primary action points, e.g. the build holding the account's slot. */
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
  setWsPreviewOverride: React.Dispatch<React.SetStateAction<WsPreviewState | null>>;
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
  // TTS
  setLatestChatReply: React.Dispatch<React.SetStateAction<string>>;
  // Session save ref
  saveSessionRef: React.MutableRefObject<(() => Promise<void>) | null>;
  // Session ID
  setCurrentSessionId: React.Dispatch<React.SetStateAction<string>>;
  sessionIdRef: React.MutableRefObject<string>;
  // Free turns (anonymous users)
  setShowAuthModal: React.Dispatch<React.SetStateAction<boolean>>;
  setAuthModalReason?: React.Dispatch<React.SetStateAction<AuthModalReason>>;
  // Build duration
  setLastBuildDurationMs: React.Dispatch<React.SetStateAction<number | null>>;
  // Git history
  refreshCommits: () => Promise<void>;
  // User ID (from NextAuth session)
  userId: string;
  // Steering queue mirror — server is the source of truth.
  setSteeringQueue: React.Dispatch<React.SetStateAction<SteeringItem[]>>;
}
