/**
 * Failed follow-up attempts are preserved, not discarded.
 *
 * When repair is exhausted on a follow-up, the project resets to the
 * pre-build commit so the last good app keeps serving. The attempt used to
 * vanish with that reset — the user was told to "try rephrasing" and lost
 * every edit. Before the reset we commit the attempt to `attempt/<ms>` in
 * the project repo so the UI can offer "keep it anyway" or "show diff".
 */
import { execFileSync } from 'child_process';

const GIT_IDENTITY = ['-c', 'user.name=Codebase', '-c', 'user.email=bot@codebase.design'];
const ATTEMPT_REF_RE = /^attempt\/\d{10,16}$/;
const MAX_LISTED_FILES = 50;
const MAX_DIFF_BYTES = 200_000;
const MAX_PRESERVED_PER_SESSION = 5;

function git(projectDir, args, { timeout = 10_000 } = {}) {
  return execFileSync('git', [...GIT_IDENTITY, ...args], {
    cwd: projectDir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
    maxBuffer: 4 * 1024 * 1024,
  });
}

export function isAttemptRef(ref) {
  return typeof ref === 'string' && ATTEMPT_REF_RE.test(ref);
}

function parseNameStatus(output) {
  return String(output || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [status, ...rest] = line.split('\t');
      return { status: status.charAt(0), path: rest[rest.length - 1] || '' };
    })
    .filter((entry) => entry.path);
}

function firstLine(value, max = 200) {
  const text = String(value || '').split('\n')[0].replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Commit the working tree as an attempt branch. Leaves HEAD on the attempt
 * commit; the caller's reset moves the working branch back.
 *
 * @param {{ projectDir: string, baseCommit: string|null, warnings?: string[], now?: number }} input
 * @returns {{ ref: string, commit: string, baseCommit: string, files: Array<{status: string, path: string}>, fileCount: number, summary: string } | null}
 */
export function preserveFailedAttempt({ projectDir, baseCommit, warnings = [], now = Date.now() }) {
  if (!projectDir || !baseCommit) return null;
  try {
    git(projectDir, ['add', '-A']);
    git(projectDir, ['commit', '--no-verify', '--allow-empty', '-q', '-m', 'attempt: follow-up that failed validation']);
    const commit = git(projectDir, ['rev-parse', 'HEAD']).trim();
    const changed = parseNameStatus(git(projectDir, ['diff', '--name-status', baseCommit, commit]));
    if (changed.length === 0) return null;
    const ref = `attempt/${now}`;
    git(projectDir, ['branch', '-f', ref, commit]);
    const reason = firstLine(warnings[0]);
    const summary = `${changed.length} file${changed.length === 1 ? '' : 's'} changed`
      + (reason ? `; validation stopped on: ${reason}` : '');
    return {
      ref,
      commit,
      baseCommit,
      files: changed.slice(0, MAX_LISTED_FILES),
      fileCount: changed.length,
      summary,
    };
  } catch {
    return null;
  }
}

/** Remember the attempt so restore can only target refs this session made. */
export function recordPreservedAttempt(session, attempt) {
  if (!session || !attempt) return;
  const list = Array.isArray(session.preservedAttempts) ? session.preservedAttempts : [];
  session.preservedAttempts = [...list.filter((a) => a.ref !== attempt.ref), attempt].slice(-MAX_PRESERVED_PER_SESSION);
}

export function findPreservedAttempt(session, ref) {
  if (!isAttemptRef(ref)) return null;
  return (session?.preservedAttempts || []).find((a) => a.ref === ref) || null;
}

/** Unified diff of an attempt against the version it was built on. */
export function attemptDiff(projectDir, attempt) {
  const patch = git(projectDir, ['diff', '--no-color', attempt.baseCommit, attempt.commit]);
  return patch.length > MAX_DIFF_BYTES
    ? { patch: patch.slice(0, MAX_DIFF_BYTES), truncated: true }
    : { patch, truncated: false };
}

/**
 * Make the attempt the current project state. Refuses when the project has
 * moved on since the rollback, so a restore can never discard later work.
 *
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function restoreAttempt(projectDir, attempt) {
  let head;
  let target;
  try {
    head = git(projectDir, ['rev-parse', 'HEAD']).trim();
    target = git(projectDir, ['rev-parse', '--verify', `${attempt.ref}^{commit}`]).trim();
  } catch {
    return { ok: false, reason: 'missing' };
  }
  if (target !== attempt.commit) return { ok: false, reason: 'missing' };
  if (head !== attempt.baseCommit) return { ok: false, reason: 'project-changed' };
  if (git(projectDir, ['status', '--porcelain', '--untracked-files=no']).trim()) return { ok: false, reason: 'project-changed' };
  git(projectDir, ['reset', '--hard', '-q', attempt.commit]);
  return { ok: true };
}
