/**
 * Containment for user-supplied paths inside a project directory.
 *
 * Lexical checks (`path.resolve` + `startsWith`) are not enough: a project can
 * contain symlinks (an imported GitHub repo, or a link the build wrote) that
 * point outside it, and `.git/` holds config that makes host-side git run
 * commands. These helpers resolve real paths and refuse `.git` so file routes
 * can only touch the project's own working tree.
 */
import path from 'path';
import { promises as fs } from 'fs';

export function isInsideRoot(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

/** True when any segment of a relative path is `.git` (any case, either slash). */
export function hasGitSegment(relativePath) {
  return String(relativePath || '')
    .split(/[\\/]+/)
    .some((segment) => segment.toLowerCase() === '.git');
}

function refusal(status, message) {
  return { error: { status, message } };
}

/**
 * Resolve an existing file or directory inside `projectRoot`, following links.
 * Returns `{ root, target, realTarget }` or `{ error: { status, message } }`.
 */
export async function resolveExistingInside(projectRoot, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) return refusal(400, 'Invalid file path');
  if (hasGitSegment(relativePath)) return refusal(403, 'Access denied: .git is not editable');
  const root = await fs.realpath(projectRoot);
  const target = path.resolve(root, relativePath);
  if (!isInsideRoot(root, target) || target === root) return refusal(403, 'Access denied: path traversal detected');
  let realTarget;
  try {
    realTarget = await fs.realpath(target);
  } catch (err) {
    if (err.code === 'ENOENT') return refusal(404, 'File not found');
    throw err;
  }
  if (!isInsideRoot(root, realTarget) || realTarget === root) return refusal(403, 'Access denied: path traversal detected');
  return { root, target, realTarget };
}

/**
 * Resolve a path that may not exist yet (create/write/rename target). The
 * nearest existing ancestor must really be inside the root, so `mkdir -p`
 * cannot walk through a symlinked directory; an existing target must too.
 */
export async function resolveCreatableInside(projectRoot, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) return refusal(400, 'Invalid file path');
  if (hasGitSegment(relativePath)) return refusal(403, 'Access denied: .git is not editable');
  const root = await fs.realpath(projectRoot);
  const target = path.resolve(root, relativePath);
  if (!isInsideRoot(root, target) || target === root) return refusal(403, 'Access denied: path traversal detected');

  let ancestor = target;
  for (;;) {
    try {
      const real = await fs.realpath(ancestor);
      if (!isInsideRoot(root, real)) return refusal(403, 'Access denied: path traversal detected');
      break;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) return refusal(403, 'Access denied: path traversal detected');
      ancestor = parent;
    }
  }
  // A dangling symlink at the target itself realpaths as ENOENT above; refuse
  // it rather than let a write create the file at the link's destination.
  const stat = await fs.lstat(target).catch(() => null);
  if (stat?.isSymbolicLink()) {
    const real = await fs.realpath(target).catch(() => null);
    if (!real || !isInsideRoot(root, real)) return refusal(403, 'Access denied: path traversal detected');
  }
  return { root, target };
}

/** Real path of `candidate` is inside the real `projectRoot` (for reads found by search). */
export async function isRealPathInside(projectRoot, candidate) {
  try {
    const [root, real] = await Promise.all([fs.realpath(projectRoot), fs.realpath(candidate)]);
    return isInsideRoot(root, real) && !hasGitSegment(path.relative(root, real));
  } catch {
    return false;
  }
}

/** Remove every symlink under `dir` (not following them). Returns how many were removed. */
export async function removeSymlinks(dir) {
  let removed = 0;
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      await fs.unlink(full);
      removed += 1;
    } else if (entry.isDirectory()) {
      removed += await removeSymlinks(full);
    }
  }
  return removed;
}
