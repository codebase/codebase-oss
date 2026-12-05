'use client';

import { useEffect } from 'react';
import { useActiveBuildStore, type BuildStatus } from '@/lib/stores/activeBuildStore';
import type { BuildOutcome } from '../types';

/**
 * Publish the workspace's build into the shared store so the rest of the app
 * can see it.
 *
 * The workspace owns the build; every other route only needs to know which
 * project is live and how it is doing, which is what the shell's "current
 * project" chip renders. Writing from a single effect here keeps the workspace
 * as the one writer — nothing else in the app sets this.
 */
export function useActiveBuildSync(params: {
  projectUuid: string | null | undefined;
  sessionId: string | null | undefined;
  isGenerating: boolean;
  buildCompleted: boolean;
  buildOutcome: BuildOutcome;
  step: string;
}): void {
  const { projectUuid, sessionId, isGenerating, buildCompleted, buildOutcome, step } = params;
  const setActiveBuild = useActiveBuildStore((state) => state.setActiveBuild);

  useEffect(() => {
    if (!projectUuid) return;

    let status: BuildStatus;
    if (isGenerating) {
      status = 'running';
    } else if (buildOutcome === 'aborted') {
      status = 'stopped';
    } else if (
      buildOutcome === 'failed' ||
      buildOutcome === 'qa-failed' ||
      buildOutcome === 'rolled-back'
    ) {
      status = 'failed';
    } else if (buildCompleted || buildOutcome === 'success') {
      status = 'completed';
    } else {
      // Opened but not built yet — still the project the user is in, so the
      // chip should point at it and offer a resume.
      status = 'stopped';
    }

    setActiveBuild({
      projectUuid,
      sessionId: sessionId ?? null,
      status,
      step: isGenerating ? step : '',
    });
  }, [projectUuid, sessionId, isGenerating, buildCompleted, buildOutcome, step, setActiveBuild]);
}
