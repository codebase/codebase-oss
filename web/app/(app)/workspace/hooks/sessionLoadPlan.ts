/**
 * What loading a saved session may change in a live workspace.
 *
 * Route hydration calls handleLoadSession with the project's session id. When
 * the socket is already bound to that session (the tab just created the
 * project), reconnecting closes the socket a build is being reported on, and
 * replacing the transcript with the stored copy wipes the turn the user just
 * sent: the store is written after the build, so it is still empty. The live
 * socket's session snapshot is authoritative then.
 */
export interface SessionLoadPlan {
  /** Close the socket and reconnect it to the loaded session. */
  reconnect: boolean;
  /** 'replace' swaps in the stored transcript; 'fill-if-empty' never drops visible turns. */
  messages: 'replace' | 'fill-if-empty';
  /** Reset in-progress build UI left over from another session. */
  resetBuildState: boolean;
}

export function planSessionLoad({
  sessionIdToLoad,
  boundSessionId,
}: {
  sessionIdToLoad: string;
  boundSessionId: string | null | undefined;
}): SessionLoadPlan {
  const alreadyBound = Boolean(boundSessionId) && boundSessionId === sessionIdToLoad;
  return alreadyBound
    ? { reconnect: false, messages: 'fill-if-empty', resetBuildState: false }
    : { reconnect: true, messages: 'replace', resetBuildState: true };
}

/**
 * Gate a session switch on a running build. The dialog promises "Switching
 * will stop it", so a confirmed switch sends `stop` for the build on the
 * current socket before the socket is rebound; a cancelled one sends nothing.
 * Returns whether the switch may proceed.
 */
export function confirmSwitchAwayFromBuild(
  isGenerating: boolean,
  ws: { readyState: number; send(payload: string): void } | null,
  confirm: (message: string) => boolean,
): boolean {
  if (!isGenerating) return true;
  if (!confirm('A build is in progress. Switching will stop it. Continue?')) return false;
  if (ws && ws.readyState === 1 /* OPEN */) {
    try {
      ws.send(JSON.stringify({ type: 'stop' }));
    } catch {
      // Socket already closing: the backend drops the build with it.
    }
  }
  return true;
}
