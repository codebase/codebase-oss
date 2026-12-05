import { broadcast } from '../../ws/protocol.js';
import { emitBuildEvent } from '../buildEventSink.js';
import { appendEvent as logSessionEvent } from '../sessionEventLog.js';

/**
 * Create a session-scoped broadcaster.
 *
 * It strips absolute project paths, persists events to JSONL, broadcasts to
 * all connected session clients, and falls back to the supplied BuildEventSink.
 * Each tab owns independent workspace state, so terminal events must reach every
 * authorized socket even when several tabs belong to the same user.
 */
export function createSessionBroadcast(session, fallbackSink) {
  const projectDir = session.projectDir;
  const stripPaths = projectDir
    ? (obj) => JSON.parse(JSON.stringify(obj, (_, value) =>
        typeof value === 'string'
          ? value.replaceAll(projectDir + '/', '').replaceAll(projectDir, '.')
          : value,
      ))
    : (obj) => obj;

  return (type, payload = {}) => {
    const clean = stripPaths(payload);
    logSessionEvent(session.sessionId, type, clean).catch(() => {});

    const clients = session.wsClients;
    if (!clients || clients.size === 0) {
      emitBuildEvent(fallbackSink, type, clean);
      return;
    }

    broadcast(clients, type, clean);
  };
}
