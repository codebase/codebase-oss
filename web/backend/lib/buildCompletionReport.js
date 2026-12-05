/**
 * What a finished build tells an API agent about itself: the agent loop's
 * completion summary and the paths it changed. Both are stored on
 * session.lastBuildOutcome (and so in project metadata), then returned by
 * GET /api/v1/builds/:id/status for completed builds.
 */

export const BUILD_SUMMARY_MAX_CHARS = 600;
export const CHANGED_FILES_MAX = 50;

// C0 + DEL + C1 control characters.
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;

/** Plain single-line text, capped; null when nothing is left. */
export function sanitizeBuildSummary(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(CONTROL_CHARS, (ch) => (/\s/.test(ch) ? ' ' : ''))
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (text.length <= BUILD_SUMMARY_MAX_CHARS) return text;
  return `${text.slice(0, BUILD_SUMMARY_MAX_CHARS - 1).trimEnd()}…`;
}

/** { summary?, changedFiles? } for a completed outcome; empty fields are omitted. */
export function completedOutcomeReport({ summary, files } = {}) {
  const cleanSummary = sanitizeBuildSummary(summary);
  const changedFiles = [...new Set(
    (Array.isArray(files) ? files : []).filter((file) => typeof file === 'string' && file.trim()),
  )].slice(0, CHANGED_FILES_MAX);
  return {
    ...(cleanSummary ? { summary: cleanSummary } : {}),
    ...(changedFiles.length ? { changedFiles } : {}),
  };
}
