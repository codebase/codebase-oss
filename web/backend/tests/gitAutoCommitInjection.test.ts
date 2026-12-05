/**
 * gitAutoCommit — command-injection regression.
 *
 * The file-mutation routes (write/create/delete/rename) auto-commit with a
 * commit message built from the user-controlled file basename. A prior
 * version passed that through a `git commit -m "..."` SHELL string, so a
 * filename like `pwn$(touch OWNED)` executed on the host (authenticated
 * RCE). gitAutoCommit now uses execFileSync argv — this test proves a
 * shell metacharacter in the message is committed as a literal and runs
 * nothing.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import { promises as fs } from 'fs';
import { existsSync } from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore — plain-JS route module
import { gitAutoCommit } from '../routes/projects.js';

let repo: string;

beforeEach(async () => {
  repo = await fs.mkdtemp(path.join(os.tmpdir(), 'gitcommit-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  await fs.writeFile(path.join(repo, 'seed.txt'), 'seed');
});

afterEach(async () => {
  await fs.rm(repo, { recursive: true, force: true });
});

function lastCommitMessage(): string {
  return execFileSync('git', ['log', '-1', '--pretty=%s'], { cwd: repo, encoding: 'utf-8' }).trim();
}

describe('gitAutoCommit injection resistance', () => {
  it('does not execute $(...) embedded in the commit message', () => {
    const marker = path.join(repo, 'PWNED_SUBSHELL');
    gitAutoCommit(repo, `edit pwn$(touch ${marker}).txt`);
    expect(existsSync(marker)).toBe(false);
    // message is committed literally
    expect(lastCommitMessage()).toContain('$(touch');
  });

  it('does not execute backtick or ; / && chained commands', () => {
    const a = path.join(repo, 'PWNED_BACKTICK');
    const b = path.join(repo, 'PWNED_SEMI');
    gitAutoCommit(repo, 'edit `touch ' + a + '`.txt');
    gitAutoCommit(repo, `edit x; touch ${b}`);
    expect(existsSync(a)).toBe(false);
    expect(existsSync(b)).toBe(false);
  });

  it('does not execute injection in the staged path argument', () => {
    const marker = path.join(repo, 'PWNED_ADDARG');
    // Even a hostile "path" reaches git add as a literal argv entry.
    gitAutoCommit(repo, 'edit file', ['--', `weird$(touch ${marker}).txt`]);
    expect(existsSync(marker)).toBe(false);
  });

  it('still produces a real commit for a normal message', () => {
    gitAutoCommit(repo, 'edit index.html');
    expect(lastCommitMessage()).toBe('edit index.html');
  });
});
