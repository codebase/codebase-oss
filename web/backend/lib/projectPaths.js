import path from 'path';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs';

/** Resolve generated project storage independently from a release's cwd. */
export function resolveGeneratedProjectsDir({
  cwd = process.cwd(),
  configured = process.env.GENERATED_PROJECTS_DIR,
} = {}) {
  const target = configured?.trim();
  if (!target) return path.resolve(cwd, 'generated-projects');
  return path.isAbsolute(target) ? path.normalize(target) : path.resolve(cwd, target);
}

/**
 * Where publish builds stage their isolated copy. It must sit under the
 * generated-projects root: the root-owned sandbox gate
 * (/usr/local/sbin/codebase-sandbox-docker, validate_project_mount) refuses a
 * `-v host:/build` source that resolves anywhere else, and publish builds that
 * staged in os.tmpdir() were all denied in production. Dot-prefixed so project
 * scans skip it.
 */
export const PUBLISH_STAGING_DIRNAME = '.publish-staging';

export function resolvePublishStagingDir(options) {
  return path.join(resolveGeneratedProjectsDir(options), PUBLISH_STAGING_DIRNAME);
}

// Characters every current account id is made of (Clerk ids, emails,
// anon_… ids). Anything else — ':' in wallet ids above all — breaks
// `docker -v host:/build`, shell quoting or URL paths downstream.
const SAFE_USER_DIR = /^[A-Za-z0-9._@+-]+$/;

/**
 * The one directory segment a user's projects live under in
 * generated-projects. Identity for ids that are already filesystem-safe so
 * existing folders never move; anything else is rewritten (':' → '__',
 * other unsafe characters → '_') and given a hash of the raw id so two ids
 * that rewrite alike cannot share a folder. Returns '' for an empty id.
 */
export function userDirName(userId) {
  const raw = typeof userId === 'string' ? userId : String(userId ?? '');
  if (!raw) return '';
  if (SAFE_USER_DIR.test(raw) && !/^\.+$/.test(raw)) return raw;
  const readable = raw
    .replace(/:/g, '__')
    .replace(/[^A-Za-z0-9._@+-]/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 100);
  const digest = createHash('sha256').update(raw).digest('hex').slice(0, 10);
  return `${readable}-${digest}`;
}

/**
 * Move a user's projects out of a pre-userDirName folder (e.g. `x402:0x…`)
 * into the safe one. Runs at most once per folder: afterwards the legacy
 * folder no longer exists. When both exist (a race with a fresh project),
 * each legacy project is moved over unless the target already has it.
 */
export function migrateLegacyUserDir(baseDir, userId, { logger = console } = {}) {
  const base = path.resolve(baseDir);
  const raw = typeof userId === 'string' ? userId : '';
  const safe = userDirName(raw);
  if (!raw || !safe || safe === raw) return false;
  const legacy = path.resolve(base, raw);
  // Only a single segment directly under base is a legacy user folder.
  if (path.dirname(legacy) !== base || path.basename(legacy) !== raw) return false;
  if (!existsSync(legacy)) return false;
  const target = path.join(base, safe);
  try {
    if (!existsSync(target)) {
      renameSync(legacy, target);
    } else {
      for (const entry of readdirSync(legacy)) {
        const destination = path.join(target, entry);
        if (!existsSync(destination)) renameSync(path.join(legacy, entry), destination);
      }
      if (readdirSync(legacy).length === 0) rmdirSync(legacy);
    }
    logger?.info?.(`[projectPaths] migrated legacy user folder ${raw} -> ${safe}`);
    return true;
  } catch (error) {
    // Another process may have migrated it between the checks above.
    if (!existsSync(legacy)) return false;
    logger?.warn?.(`[projectPaths] legacy user folder migration failed for ${safe}: ${error.message}`);
    return false;
  }
}

/** `<base>/<userDirName(userId)>`, migrating a legacy folder first. Null for an unusable id. */
export function resolveUserProjectsDir(baseDir, userId, options) {
  const name = userDirName(userId);
  if (!name) return null;
  const base = path.resolve(baseDir);
  const dir = path.resolve(base, name);
  if (path.dirname(dir) !== base) return null;
  migrateLegacyUserDir(base, userId, options);
  return dir;
}

/**
 * Map a project path (absolute, or relative to base as Convex stores it)
 * whose first segment is a legacy unsafe user folder onto the safe folder,
 * migrating that folder on the way. Other paths are returned resolved but
 * otherwise untouched.
 */
export function remapLegacyProjectPath(baseDir, projectPath, options) {
  if (!projectPath) return projectPath;
  const base = path.resolve(baseDir);
  const absolute = path.isAbsolute(projectPath) ? projectPath : path.join(base, projectPath);
  const relative = path.relative(base, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return absolute;
  const [segment, ...rest] = relative.split(path.sep);
  const safe = userDirName(segment);
  if (!safe || safe === segment) return absolute;
  resolveUserProjectsDir(base, segment, options);
  return path.join(base, safe, ...rest);
}
