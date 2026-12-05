/**
 * Git Service (Q-21) — Non-blocking git operations wrapper.
 *
 * All operations use execFile (async) rather than execSync.
 * Errors return structured results, never throw — callers decide
 * whether a git failure is fatal.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createLogger } from '../lib/logger.js';

const exec = promisify(execFile);
const log = createLogger('GitService');

const GIT_TIMEOUT = 10_000; // 10s per operation
const GIT_ENV = { GIT_TERMINAL_PROMPT: '0' };

async function git(cwd, args) {
  try {
    const { stdout } = await exec('git', args, {
      cwd,
      timeout: GIT_TIMEOUT,
      env: { ...process.env, ...GIT_ENV },
    });
    return { ok: true, output: stdout.trim() };
  } catch (err) {
    return { ok: false, output: '', error: err.stderr?.trim() || err.message };
  }
}

// git parses any arg beginning with '-' as an option, so a caller-supplied ref
// like "-D", "--upload-pack=…", or "--output=…" would be an argument injection
// (execFile blocks shell metacharacters, NOT option smuggling). Branch/ref names
// here come from user-facing project APIs, so allow only a conservative ref
// subset: no leading dash, no "..", plain ref characters.
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
function isSafeRef(ref) {
  return typeof ref === 'string' && ref.length <= 255 && !ref.includes('..') && SAFE_REF.test(ref);
}
const INVALID_REF = { ok: false, output: '', error: 'invalid git ref' };

/**
 * Create a new branch from the current HEAD.
 */
export async function createBranch(cwd, branchName) {
  if (!isSafeRef(branchName)) return INVALID_REF;
  // Commit any pending changes first so the new branch starts clean
  await git(cwd, ['add', '-A']);
  await git(cwd, ['commit', '-m', `checkpoint before branch ${branchName}`, '--allow-empty']);

  const result = await git(cwd, ['checkout', '-b', branchName]);
  if (!result.ok) log.warn('createBranch failed', { cwd, branchName, error: result.error });
  return result;
}

/**
 * Switch to an existing branch.
 */
export async function switchBranch(cwd, branchName) {
  if (!isSafeRef(branchName)) return INVALID_REF;
  // Stash any uncommitted work
  await git(cwd, ['stash', '--include-untracked']);
  const result = await git(cwd, ['checkout', branchName]);
  if (!result.ok) log.warn('switchBranch failed', { cwd, branchName, error: result.error });
  return result;
}

/**
 * List all branches with metadata.
 */
export async function listBranches(cwd) {
  const result = await git(cwd, [
    'branch', '--list', '--format=%(refname:short)|%(objectname:short)|%(creatordate:iso)',
  ]);
  if (!result.ok) return [];

  return result.output.split('\n').filter(Boolean).map(line => {
    const [name, hash, date] = line.split('|');
    return { name, hash, date, isActive: false };
  });
}

/**
 * Get the current branch name.
 */
export async function currentBranch(cwd) {
  const result = await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return result.ok ? result.output : 'main';
}

/**
 * Get a diff summary between two branches.
 */
export async function diffBranches(cwd, from, to) {
  if (!isSafeRef(from) || !isSafeRef(to)) return { summary: '', files: [] };
  const stat = await git(cwd, ['diff', '--stat', `${from}..${to}`]);
  const files = await git(cwd, ['diff', '--name-status', `${from}..${to}`]);

  const changedFiles = files.ok
    ? files.output.split('\n').filter(Boolean).map(line => {
        const [status, ...pathParts] = line.split('\t');
        return { status, path: pathParts.join('\t') };
      })
    : [];

  return {
    summary: stat.ok ? stat.output : '',
    files: changedFiles,
  };
}

/**
 * Get commit log for a branch.
 */
export async function commitLog(cwd, branch, limit = 20) {
  if (branch && !isSafeRef(branch)) return [];
  const n = Math.max(1, Math.min(500, Number.parseInt(limit, 10) || 20));
  const result = await git(cwd, [
    'log', branch || 'HEAD', `--max-count=${n}`,
    '--format=%H|%h|%s|%ai|%an',
  ]);
  if (!result.ok) return [];

  return result.output.split('\n').filter(Boolean).map(line => {
    const [hash, shortHash, subject, date, author] = line.split('|');
    return { hash, shortHash, subject, date, author };
  });
}

/**
 * Commit all changes with a message.
 */
export async function commitAll(cwd, message) {
  await git(cwd, ['add', '-A']);
  const result = await git(cwd, ['commit', '-m', message, '--allow-empty']);
  return result;
}

/**
 * Merge a source branch into the current branch.
 * Returns { ok, conflicts } — conflicts is a list of file paths if merge fails.
 */
export async function mergeBranch(cwd, sourceBranch) {
  if (!isSafeRef(sourceBranch)) return { ok: false, conflicts: [] };
  const result = await git(cwd, ['merge', '--no-ff', sourceBranch]);
  if (result.ok) return { ok: true, conflicts: [] };

  // Check for conflicts
  const conflicts = await git(cwd, ['diff', '--name-only', '--diff-filter=U']);
  if (conflicts.ok && conflicts.output) {
    return { ok: false, conflicts: conflicts.output.split('\n').filter(Boolean) };
  }

  // Abort failed merge
  await git(cwd, ['merge', '--abort']);
  return { ok: false, conflicts: [], error: result.error };
}
