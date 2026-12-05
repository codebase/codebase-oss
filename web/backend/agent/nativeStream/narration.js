import {
  glueNarrate,
  glueOpeningNarration,
  isGlueAvailable,
} from '../../glue/glueClient.js';

const NARRATION_INTERVAL_MS = 15_000;
const INSPECTION_TOOLS = new Set(['read_file', 'search_files', 'list_files']);

// Glue narrations are long-form ("Building the project structure now —
// scaffolding the React app and wiring routing..."), but the in-card
// spinner label only has room for a short status. Take the first sentence
// (or first ~80 chars) and strip trailing punctuation so it reads like a
// progress line: "Building the project structure now".
function toProgressLabel(text) {
  if (!text || typeof text !== 'string') return null;
  const firstSentence = text.split(/[.!?\n]/)[0]?.trim();
  if (!firstSentence) return null;
  const truncated = firstSentence.length > 80
    ? firstSentence.slice(0, 77).trimEnd() + '...'
    : firstSentence;
  return truncated;
}

export function startOpeningNarration({ session, isFollowUp, sendAll, log, signal }) {
  if (!isGlueAvailable() || signal?.aborted) return;

  return glueOpeningNarration({
    appName: session.appName,
    originalPrompt: session.originalPrompt,
    isFollowUp,
    followUpPrompt: isFollowUp ? session.lastFollowUpPrompt : undefined,
  })
    .then((text) => {
      if (!text || signal?.aborted) return;
      sendAll('narration', { text });
      const label = toProgressLabel(text);
      if (label) sendAll('progress', { message: label, data: label });
      return text;
    })
    .catch((err) => log.debug('Opening narration failed', { error: err.message }));
}

export function startNarrationInterval({ session, isFollowUp, sendAll, actionLog, log, signal, openingNarration }) {
  if (!isGlueAvailable() || signal?.aborted) return null;

  let narrating = false;
  let lastNarration = null;
  let narratedInspection = false;
  let activeStream = false;
  const interval = setInterval(async () => {
    if (signal?.aborted || actionLog.length === 0 || narrating) return;
    const batch = [...actionLog];
    const inspectionOnly = batch.every(action => INSPECTION_TOOLS.has(action.toolName));
    // Reading more files is still the same review phase, not a new chat update.
    // The ordinary tool/progress events continue to show that detailed activity.
    if (inspectionOnly && narratedInspection) {
      actionLog.splice(0, batch.length);
      return;
    }
    narrating = true;
    let started = false;
    try {
      if (!lastNarration && openingNarration) lastNarration = await openingNarration || null;
      if (signal?.aborted) return;
      const narration = await glueNarrate(batch.map(action => action.text), {
        appName: session.appName,
        originalPrompt: session.originalPrompt,
        isFollowUp,
        followUpPrompt: isFollowUp ? session.lastFollowUpPrompt : undefined,
        onDelta: (delta) => {
          if (signal?.aborted) return;
          if (!started) {
            sendAll('narration-start', {});
            started = true;
            activeStream = true;
          }
          sendAll('narration-delta', { text: delta });
        },
        lastNarration,
      });
      if (signal?.aborted) return;
      if (narration) {
        if (!started) sendAll('narration-start', {});
        sendAll('narration', { text: narration });
        const label = toProgressLabel(narration);
        if (label) sendAll('progress', { message: label, data: label });
        lastNarration = narration;
        narratedInspection = inspectionOnly;
      } else if (started) {
        sendAll('narration', { text: '' });
      }
      // Preserve actions appended while the narrator was awaiting its model.
      actionLog.splice(0, batch.length);
    } catch (err) {
      if (signal?.aborted) return;
      if (started) sendAll('narration', { text: '' });
      log.warn('Narration failed', { error: err.message });
    } finally {
      narrating = false;
      activeStream = false;
    }
  }, NARRATION_INTERVAL_MS);
  signal?.addEventListener('abort', () => {
    clearInterval(interval);
    if (activeStream) sendAll('narration', { text: '' });
    activeStream = false;
  }, { once: true });
  return interval;
}
