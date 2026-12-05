'use client';

import { useEffect, useRef, useCallback } from 'react';
import { persistSessionBuildLog } from '@/lib/projectMeta';
import { rateLimitBackoffMs } from '@/lib/rateLimitBackoff';
import type { BuildLogEntry, ToolExecution } from '../types';
import { isAnonymousUser } from '../utils';

const DEBOUNCE_MS = 2500;
const MAX_PERSISTED_ENTRIES = 500;

export function useBuildLogPersist(
  sessionId: string,
  userId: string,
  buildLog: BuildLogEntry[],
  toolExecutions: ToolExecution[],
) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastWrittenRef = useRef({ logLen: 0, toolLen: 0 });
  // After a 429, hold writes until the server's Retry-After has passed.
  const pausedUntilRef = useRef(0);
  const canPersist = Boolean(sessionId) && !isAnonymousUser(userId);

  const flush = useCallback(() => {
    if (!canPersist) return;
    if (Date.now() < pausedUntilRef.current) return;
    const logLen = buildLog.length;
    const toolLen = toolExecutions.length;
    if (logLen === lastWrittenRef.current.logLen &&
        toolLen === lastWrittenRef.current.toolLen) return;

    const previous = lastWrittenRef.current;
    lastWrittenRef.current = { logLen, toolLen };
    persistSessionBuildLog(sessionId, {
      buildLogEntries: buildLog.slice(-MAX_PERSISTED_ENTRIES),
      toolExecutionLog: toolExecutions.slice(-MAX_PERSISTED_ENTRIES),
    }).catch(err => {
      const backoffMs = rateLimitBackoffMs(err);
      if (backoffMs !== null) {
        // Not written: resend the latest log once the backoff ends.
        lastWrittenRef.current = previous;
        pausedUntilRef.current = Date.now() + backoffMs;
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(() => flushRef.current(), backoffMs);
        return;
      }
      console.warn('[useBuildLogPersist] flush failed:', err);
    });
  }, [sessionId, canPersist, buildLog, toolExecutions]);

  // Keep flush ref current for beforeunload
  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => () => { if (retryTimerRef.current) clearTimeout(retryTimerRef.current); }, []);

  // Debounced write on changes
  useEffect(() => {
    if (!canPersist) return;
    const logLen = buildLog.length;
    const toolLen = toolExecutions.length;
    if (logLen === lastWrittenRef.current.logLen &&
        toolLen === lastWrittenRef.current.toolLen) return;

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, DEBOUNCE_MS);

    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [canPersist, buildLog, toolExecutions, flush]);

  // Flush on page unload (keepalive fetch survives teardown)
  useEffect(() => {
    if (!canPersist) return;
    const handler = () => flushRef.current();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [canPersist]);
}
