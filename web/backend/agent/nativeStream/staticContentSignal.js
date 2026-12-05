/**
 * First-content signal for static-serve previews.
 *
 * A Vite preview shows a build filling in through HMR, and the workspace lifts
 * its first-build overlay once the app root compiles. A static scaffold is
 * served from disk and reloads live (staticPreviewServer.js --watch), but no
 * event told the workspace that the starter page had become the user's app,
 * so the overlay stayed up for the whole model loop (7+ minutes on a d4f
 * first build, 2026-10-02). This module names that moment: the first write to
 * the file the browser renders — the HTML entry or the scaffold's root page.
 * Support modules and styles do not count; the starter is still what shows.
 *
 * Event:
 *   preview-content-started { projectId, filePath, sinceBuildStartMs }
 */

/** The file each static scaffold renders at `/` — what the user actually sees. */
export const STATIC_ROOT_CONTENT_PATHS = Object.freeze(new Set([
  'index.html',        // every static scaffold; the whole app on vanilla-minimal
  'src/main.js',       // scaffold-vanilla: appConfig (name, routes, navigation)
  'src/pages/home.js', // scaffold-vanilla: the '/' route
  'src/game.js',       // scaffold-game: the KAPLAY entry
]));

export function isStaticRootContentPath(relativePath) {
  if (typeof relativePath !== 'string') return false;
  const normalized = relativePath.replace(/^\.\//, '').replace(/^\/+/, '');
  return STATIC_ROOT_CONTENT_PATHS.has(normalized);
}

/**
 * Announce the first root write of a static build, once.
 *
 * @param {object} opts
 * @param {object} opts.session   needs projectType, projectId, buildStartedAt
 * @param {(type: string, payload: object) => void} opts.sendAll
 * @param {{ info?: Function }} [opts.log]
 * @param {() => number} [opts.now]
 */
export function createStaticContentAnnouncer({ session, sendAll, log, now = Date.now }) {
  let announced = false;
  return {
    /** @returns {boolean} whether this write produced the announcement */
    noteFileWritten(relativePath) {
      if (announced || session?.projectType !== 'static') return false;
      if (!isStaticRootContentPath(relativePath)) return false;
      announced = true;
      const sinceBuildStartMs = session.buildStartedAt ? now() - session.buildStartedAt : null;
      const payload = { projectId: session.projectId, filePath: relativePath, sinceBuildStartMs };
      sendAll('preview-content-started', payload);
      log?.info?.('preview-content-started', { sessionId: session.sessionId, ...payload });
      return true;
    },
  };
}
