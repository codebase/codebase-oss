/**
 * Host-side git runs inside user project directories, so a project's own
 * `.git/config` must never be able to make git execute commands (fsmonitor,
 * hooks, ssh/pager/editor overrides). Git applies `GIT_CONFIG_KEY_n` /
 * `GIT_CONFIG_VALUE_n` environment config with command-line precedence, above
 * repository config, and every child process inherits it — so setting it once
 * on the backend's environment covers every git call the backend spawns.
 */
export const HARDENED_GIT_CONFIG = [
  ['core.fsmonitor', 'false'],
  ['core.hooksPath', '/dev/null'],
  ['core.sshCommand', 'ssh'],
  ['core.pager', 'cat'],
  ['core.editor', 'true'],
  ['protocol.ext.allow', 'never'],
  ['protocol.file.allow', 'user'],
];

/** Append the hardened config to `env` (idempotent). Returns `env`. */
export function hardenGitEnv(env = process.env) {
  if (env.CODEBASE_GIT_HARDENED === '1') return env;
  let count = Number.parseInt(env.GIT_CONFIG_COUNT || '0', 10);
  if (!Number.isFinite(count) || count < 0) count = 0;
  for (const [key, value] of HARDENED_GIT_CONFIG) {
    env[`GIT_CONFIG_KEY_${count}`] = key;
    env[`GIT_CONFIG_VALUE_${count}`] = value;
    count += 1;
  }
  env.GIT_CONFIG_COUNT = String(count);
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.CODEBASE_GIT_HARDENED = '1';
  return env;
}
