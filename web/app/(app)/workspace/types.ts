/**
 * Workspace shared types
 */

export interface QuestionOption {
  id: string;
  label: string;
  description?: string;
}

export interface Question {
  id: string;
  question: string;
  options: QuestionOption[];
  allowMultiple: boolean;
  required: boolean;
}

export interface SpecMessageData {
  type: string;
  text?: string;
  data: {
    id?: string;
    name?: string;
    path?: string;
    type?: string;
    file?: string;
    changes?: string[];
    impact?: string;
    context?: string;
    questions?: Question[];
    title?: string;
    subtitle?: string;
    features?: string[];
  };
  _adaptive?: boolean;
  _canFinish?: boolean;
  _questionNumber?: number;
  _answered?: boolean;
  _answers?: Record<string, string[]>;
  _frozen?: boolean;
  _steps?: string[];
  _subtitle?: string;
  _narration?: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface FileInfo {
  path: string;
  name: string;
  type: 'file' | 'folder';
  content?: string;
  size?: number;
  fullPath?: string;
}

export interface ToolExecution {
  id: string;
  name: string;
  status: 'executing' | 'completed' | 'error';
  args?: Record<string, unknown>;
  timestamp: string;
  result?: Record<string, unknown> | string | null;
  error?: string;
}

export interface SavedSession {
  id: string;
  sessionId: string;
  name: string;
  messageCount: number;
  projectId: string | null;
  model: string | null;
  projectPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedSession {
  id: string;
  sessionId: string;
  name: string;
  messages: Array<{ role: string; content: string; timestamp?: string }>;
  projectId: string | null;
  model: string | null;
  projectPath: string | null;
  buildLogEntries?: BuildLogEntry[];
  toolExecutionLog?: ToolExecution[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionCache {
  messages: Message[];
  appName: string;
  planMarkdown: string | null;
  buildCompleted: boolean;
  files: FileInfo[];
  activeTab: string;
  projectId: string | null;
  devServerUrl: string | null;
  buildLogEntries?: BuildLogEntry[];
  toolExecutionLog?: ToolExecution[];
  timestamp: number;
}

export interface FileTreeResult {
  tree: Array<{ value: string; label: string; children?: FileTreeResult['tree'] }>;
  fileMap: Map<string, FileInfo>;
}

/**
 * Outcome of the most recent build attempt. Drives the build surface's
 * terminal status and any follow-up CTAs (e.g. "restore last working version"
 * when qa-failed). Mirrors backend evaluateBuildOutcome().
 *   - null         : no build has finished yet (chat-only or in-flight)
 *   - 'success'    : build done, preview available
 *   - 'qa-failed'  : build ran but failed QA (last working preview may remain available)
 *   - 'rolled-back': repair loop rolled back to a prior commit
 *   - 'failed'     : agent loop or tooling errored before producing a build
 *   - 'aborted'    : user cancelled the run
 */
export type BuildOutcome = 'success' | 'qa-failed' | 'rolled-back' | 'failed' | 'incomplete' | 'aborted' | null;

// ─── Quality pass ─────────────────────────────────────────────────────
// Mirror of the backend `quality-pass` event (agent/nativeStream/readyEarly.js):
// the browser checks, repair and finishing steps that run after the app is
// already servable (`preview-ready-early`) and before `done`. Steps with
// `background: true` run after `done` (images, review).
export interface QualityPassState {
  phase: 'started' | 'step' | 'finished';
  step?: string;
  message?: string;
  result?: 'clean' | 'patched' | 'notes' | 'rolled-back' | 'failed';
  patched?: boolean;
  repairAttempts?: number;
  background?: boolean;
}

// ─── Quality notes ────────────────────────────────────────────────────
// Advisory findings from a PASSING build (backend agent/build/qualityNotes.js).
// Product language only; the gate code rides along for telemetry, never for
// display. The user chooses to fix or dismiss — the platform never auto-repairs.
export interface QualityNote {
  id: string;
  code: string;
  confidence: 'high' | 'low';
  title: string;
  evidence: string;
  fixHint: string;
}

export interface QualityNotes {
  version: number;
  headline: string;
  primary: QualityNote[];
  more: QualityNote[];
}

// ─── Preserved attempts ───────────────────────────────────────────────
// A follow-up that failed its checks is rolled back, but the backend keeps
// the attempt on an `attempt/<ms>` branch (backend agent/attemptBranch.js) so
// the user can look at it or keep it anyway.
export interface AttemptFileChange {
  status: string;
  path: string;
}

export interface PreservedAttempt {
  ref: string;
  commit: string;
  baseCommit?: string;
  files: AttemptFileChange[];
  fileCount: number;
  summary: string;
}

export interface AttemptDiff {
  ref: string;
  patch: string;
  truncated: boolean;
  files: AttemptFileChange[];
}

/** Which attempt request is waiting on the server, so its refusal is not a build failure. */
export type AttemptAction = 'diff' | 'restore' | null;

export interface BuildLogEntry {
  id: string;
  time: string;
  type: 'phase' | 'tool' | 'file' | 'task' | 'info' | 'error' | 'tokens' | 'security-critical' | 'security-warning';
  text: string;
  detail?: string;
  status?: string;
  repeatCount?: number;
}

export interface ColorScheme {
  pageBg: string;
  panelBg: string;
  cardBg: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textSecondary: string;
  accent: string;
  accentMuted: string;
  accentBorder: string;
}

// ─── File Editor types ────────────────────────────────────────────────
export type EditorMode = 'view' | 'advanced';

export interface FileSuggestion {
  id: string;
  filePath: string;
  original: string;
  suggested: string;
  description: string;
  status: 'pending' | 'applied' | 'dismissed';
}

export interface FileEditorState {
  mode: EditorMode;
  selectedFile: FileInfo | null;
  content: string;
  originalContent: string;
  isModified: boolean;
  isLoading: boolean;
  error: string | null;
  suggestions: FileSuggestion[];
}

// ─── Steering queue ────────────────────────────────────────────────────
// Mirror of the backend `getSteeringSnapshot` shape. Server is the
// source of truth; the UI never invents items locally.
export interface SteeringItem {
  id: string;
  kind: 'user-steer';
  text: string;
  at: number;
}

export const STEERING_QUEUE_CAP = 5;
