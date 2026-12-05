/**
 * Ownership proof for anonymously owned projects.
 *
 * An anon_* project id is learnable (share links, referers, logs), so it can
 * never be the capability by itself. The creating browser holds the
 * server-signed cb_anon cookie (lib/anonymousCookie.js), and the session that
 * created the project wrote a hash of it into the project metadata as
 * `anonBinding`. Only a request carrying that same cookie acts as the owner.
 * Projects with no recorded binding are refused: nobody can prove ownership.
 */
import { anonBinding, readAnonCookie } from './anonymousCookie.js';
import { readMetadata } from './metadata.js';

export function isAnonymousProjectOwner(userId) {
  return typeof userId === 'string' && userId.startsWith('anon_');
}

async function recordedBinding(project) {
  if (typeof project?.anonBinding === 'string' && project.anonBinding) return project.anonBinding;
  if (!project?.path) return null;
  const metadata = await readMetadata(project.path).catch(() => null);
  return typeof metadata?.anonBinding === 'string' && metadata.anonBinding ? metadata.anonBinding : null;
}

/** True when `req` carries the signed anon cookie that created `project`. */
export async function callerHoldsAnonProject(req, project) {
  if (!isAnonymousProjectOwner(project?.userId)) return false;
  const caller = anonBinding(readAnonCookie(req));
  if (!caller) return false;
  const owner = await recordedBinding(project);
  return Boolean(owner) && owner === caller;
}
