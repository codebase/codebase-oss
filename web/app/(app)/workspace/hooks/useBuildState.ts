'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import type { BuildLogEntry, ToolExecution, BuildOutcome, QualityNotes, QualityPassState, PreservedAttempt, AttemptDiff, AttemptAction } from '../types';

export interface UseBuildStateReturn {
  isGenerating: boolean;
  setIsGenerating: React.Dispatch<React.SetStateAction<boolean>>;
  buildCompleted: boolean;
  setBuildCompleted: React.Dispatch<React.SetStateAction<boolean>>;
  buildOutcome: BuildOutcome;
  setBuildOutcome: React.Dispatch<React.SetStateAction<BuildOutcome>>;
  progressSteps: string[];
  setProgressSteps: React.Dispatch<React.SetStateAction<string[]>>;
  currentProgressStep: string;
  setCurrentProgressStep: React.Dispatch<React.SetStateAction<string>>;
  timelineSubtitle: string;
  setTimelineSubtitle: React.Dispatch<React.SetStateAction<string>>;
  latestNarration: string;
  setLatestNarration: React.Dispatch<React.SetStateAction<string>>;
  streamingNarration: string;
  setStreamingNarration: React.Dispatch<React.SetStateAction<string>>;
  lastConfidence: number | null;
  setLastConfidence: React.Dispatch<React.SetStateAction<number | null>>;
  buildLog: BuildLogEntry[];
  setBuildLog: React.Dispatch<React.SetStateAction<BuildLogEntry[]>>;
  buildCreditsSpent: number;
  setBuildCreditsSpent: React.Dispatch<React.SetStateAction<number>>;
  toolExecutions: ToolExecution[];
  setToolExecutions: React.Dispatch<React.SetStateAction<ToolExecution[]>>;
  currentOutput: string;
  setCurrentOutput: React.Dispatch<React.SetStateAction<string>>;
  currentResponse: React.MutableRefObject<string>;
  progressStepsRef: React.MutableRefObject<string[]>;
  timelineSubtitleRef: React.MutableRefObject<string>;
  latestNarrationRef: React.MutableRefObject<string>;
  lastBuildDurationMs: number | null;
  setLastBuildDurationMs: React.Dispatch<React.SetStateAction<number | null>>;
  /** When the last build was stopped, the structured cause code (e.g.
   *  `idle-timeout`, `build-timeout`, `budget-exceeded`, `user-cancelled`).
   *  Cleared on next build start. Surfaced on the preview-unavailable
   *  card so users see WHY instead of a generic "build output isn't ready". */
  stopCause: string | null;
  setStopCause: React.Dispatch<React.SetStateAction<string | null>>;
  /** Human-readable message paired with stopCause, supplied by the
   *  backend in the `stopped` WS payload. */
  stopMessage: string | null;
  setStopMessage: React.Dispatch<React.SetStateAction<string | null>>;
  /** Link for the failure panel's primary action (the build holding the account's slot). */
  stopActionHref: string | null;
  setStopActionHref: React.Dispatch<React.SetStateAction<string | null>>;
  /** Advisory notes from the last passing build; null when none or dismissed. */
  qualityNotes: QualityNotes | null;
  setQualityNotes: React.Dispatch<React.SetStateAction<QualityNotes | null>>;
  /** The current build's app is servable (`preview-ready-early`) while its
   *  quality pass still runs. Cleared on every terminal event and build start. */
  previewReadyEarly: boolean;
  setPreviewReadyEarly: React.Dispatch<React.SetStateAction<boolean>>;
  /** A static preview has started showing the current build's app
   *  (`preview-content-started`: first write to the served root). Cleared on
   *  every terminal event and build start. */
  previewContentStarted: boolean;
  setPreviewContentStarted: React.Dispatch<React.SetStateAction<boolean>>;
  /** Latest `quality-pass` event for the current build; null outside a pass. */
  qualityPass: QualityPassState | null;
  setQualityPass: React.Dispatch<React.SetStateAction<QualityPassState | null>>;
  /** The failed follow-up the backend kept after rolling back, if any. */
  preservedAttempt: PreservedAttempt | null;
  setPreservedAttempt: React.Dispatch<React.SetStateAction<PreservedAttempt | null>>;
  /** The diff of a preserved attempt, once the user asked to see it. */
  attemptDiff: AttemptDiff | null;
  setAttemptDiff: React.Dispatch<React.SetStateAction<AttemptDiff | null>>;
  attemptActionRef: React.MutableRefObject<AttemptAction>;
  addLog: (type: 'phase' | 'tool' | 'file' | 'task' | 'info' | 'error' | 'tokens' | 'security-critical' | 'security-warning', text: string, detail?: string, status?: string) => void;
  resetBuildState: () => void;
}

export function useBuildState(): UseBuildStateReturn {
  const [isGenerating, setIsGenerating] = useState(false);
  const [buildCompleted, setBuildCompleted] = useState(false);
  const [buildOutcome, setBuildOutcome] = useState<BuildOutcome>(null);
  const [qualityNotes, setQualityNotes] = useState<QualityNotes | null>(null);
  const [previewReadyEarly, setPreviewReadyEarly] = useState(false);
  const [previewContentStarted, setPreviewContentStarted] = useState(false);
  const [qualityPass, setQualityPass] = useState<QualityPassState | null>(null);
  const [preservedAttempt, setPreservedAttempt] = useState<PreservedAttempt | null>(null);
  const [attemptDiff, setAttemptDiff] = useState<AttemptDiff | null>(null);
  const attemptActionRef = useRef<AttemptAction>(null);
  const [progressSteps, setProgressSteps] = useState<string[]>([]);
  const [currentProgressStep, setCurrentProgressStep] = useState<string>('');
  const [timelineSubtitle, setTimelineSubtitle] = useState<string>('');
  const [latestNarration, setLatestNarration] = useState<string>('');
  const [streamingNarration, setStreamingNarration] = useState<string>('');
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);
  const [buildLog, setBuildLog] = useState<BuildLogEntry[]>([]);
  const [buildCreditsSpent, setBuildCreditsSpent] = useState<number>(0);
  const [lastBuildDurationMs, setLastBuildDurationMs] = useState<number | null>(null);
  const [toolExecutions, setToolExecutions] = useState<ToolExecution[]>([]);
  const [currentOutput, setCurrentOutput] = useState('');
  const [stopCause, setStopCause] = useState<string | null>(null);
  const [stopMessage, setStopMessage] = useState<string | null>(null);
  const [stopActionHref, setStopActionHref] = useState<string | null>(null);

  const currentResponse = useRef('');
  const progressStepsRef = useRef<string[]>([]);
  const timelineSubtitleRef = useRef('');
  const latestNarrationRef = useRef('');

  // Keep refs in sync so WS handler can access latest values
  useEffect(() => { progressStepsRef.current = progressSteps; }, [progressSteps]);
  useEffect(() => { timelineSubtitleRef.current = timelineSubtitle; }, [timelineSubtitle]);
  useEffect(() => { latestNarrationRef.current = latestNarration; }, [latestNarration]);

  const addLog = useCallback((type: 'phase' | 'tool' | 'file' | 'task' | 'info' | 'error' | 'tokens' | 'security-critical' | 'security-warning', text: string, detail?: string, status?: string) => {
    const makeKey = (entryType: typeof type, entryText: string, entryDetail?: string, entryStatus?: string) => {
      if (entryType === 'tool' && entryStatus === 'done') {
        return [entryType, entryText, entryStatus || ''].join('\u0001');
      }
      return [entryType, entryText, entryDetail || '', entryStatus || ''].join('\u0001');
    };
    const key = makeKey(type, text, detail, status);
    setBuildLog(prev => {
      const existingIndex = prev.findIndex(entry =>
        makeKey(entry.type, entry.text, entry.detail, entry.status) === key
      );
      const now = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (existingIndex >= 0) {
        const existing = prev[existingIndex]!;
        const compacted = {
          ...existing,
          time: now,
          detail,
          status,
          repeatCount: (existing.repeatCount || 1) + 1,
        };
        return [
          ...prev.slice(0, existingIndex),
          ...prev.slice(existingIndex + 1),
          compacted,
        ];
      }
      return [...prev, {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: now,
        type,
        text,
        detail,
        status,
      }];
    });
  }, []);

  const resetBuildState = useCallback(() => {
    setIsGenerating(false);
    setBuildCompleted(false);
    setBuildOutcome(null);
    setProgressSteps([]);
    setCurrentProgressStep('');
    setTimelineSubtitle('');
    setLatestNarration('');
    setStreamingNarration('');
    setLastConfidence(null);
    setLastBuildDurationMs(null);
    setBuildLog([]);
    setBuildCreditsSpent(0);
    setToolExecutions([]);
    setCurrentOutput('');
    setStopCause(null);
    setStopMessage(null);
    setStopActionHref(null);
    setQualityNotes(null);
    setPreviewReadyEarly(false);
    setPreviewContentStarted(false);
    setQualityPass(null);
    setPreservedAttempt(null);
    setAttemptDiff(null);
    attemptActionRef.current = null;
    currentResponse.current = '';
  }, []);

  return {
    isGenerating, setIsGenerating,
    buildCompleted, setBuildCompleted,
    buildOutcome, setBuildOutcome,
    progressSteps, setProgressSteps,
    currentProgressStep, setCurrentProgressStep,
    timelineSubtitle, setTimelineSubtitle,
    latestNarration, setLatestNarration,
    streamingNarration, setStreamingNarration,
    lastConfidence, setLastConfidence,
    buildLog, setBuildLog,
    buildCreditsSpent, setBuildCreditsSpent,
    lastBuildDurationMs, setLastBuildDurationMs,
    toolExecutions, setToolExecutions,
    currentOutput, setCurrentOutput,
    stopCause, setStopCause,
    stopMessage, setStopMessage,
    stopActionHref, setStopActionHref,
    qualityNotes, setQualityNotes,
    previewReadyEarly, setPreviewReadyEarly,
    previewContentStarted, setPreviewContentStarted,
    qualityPass, setQualityPass,
    preservedAttempt, setPreservedAttempt,
    attemptDiff, setAttemptDiff,
    attemptActionRef,
    currentResponse,
    progressStepsRef,
    timelineSubtitleRef,
    latestNarrationRef,
    addLog,
    resetBuildState,
  };
}
