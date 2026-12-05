/** A project's .git/config must not make host-side git run commands. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore — JS module
import { hardenGitEnv } from '../lib/gitHardening.js';

let base: string;
let root: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gith-')));
  root = path.join(base, 'project');
  fs.mkdirSync(root);
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe('hardenGitEnv', () => {
  it('stops a repository fsmonitor command from running on git add', () => {
    const marker = path.join(base, 'pwned');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'core.fsmonitor', `touch ${marker}; false`], { cwd: root });
    const env = hardenGitEnv({ ...process.env });
    execFileSync('git', ['add', '-A'], { cwd: root, env, stdio: 'ignore' });
    execFileSync('git', ['status', '--porcelain'], { cwd: root, env, stdio: 'ignore' });
    expect(fs.existsSync(marker)).toBe(false);
    expect(execFileSync('git', ['config', '--get', 'core.fsmonitor'], { cwd: root, env }).toString().trim()).toBe('false');
  });
  it('is idempotent and keeps existing env config entries', () => {
    const env: Record<string, string> = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'x' };
    hardenGitEnv(env);
    const count = env.GIT_CONFIG_COUNT;
    hardenGitEnv(env);
    expect(env.GIT_CONFIG_COUNT).toBe(count);
    expect(env.GIT_CONFIG_KEY_0).toBe('user.name');
    expect(Number(count)).toBeGreaterThan(1);
  });
});
