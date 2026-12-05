/**
 * Host-side writers must not follow symlinks the agent planted inside the
 * project (its shell can create them) to write outside the project.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore — JS module
import { createSessionTools } from '../agent/tools/session.js';
// @ts-ignore — JS module
import { truncateOutput, writeFileNoFollow } from '../agent/tools/shared.js';
// @ts-ignore — JS module
import { saveMemory, updateProjectOverview, loadMemories } from '../agent/memoryManager.js';

let root: string;
let project: string;
let outside: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'host-write-')));
  project = path.join(root, 'project');
  outside = path.join(root, 'outside');
  await fs.mkdir(project);
  await fs.mkdir(outside);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

const silentLog = { warn() {}, info() {}, debug() {}, error() {} };

describe('host writers refuse planted symlinks', () => {
  it('propose_plan does not write plan.md through a symlink', async () => {
    const victim = path.join(outside, 'victim.txt');
    await fs.writeFile(victim, 'original');
    await fs.symlink(victim, path.join(project, 'plan.md'));
    const tools = createSessionTools({
      projectId: 'p', session: { projectDir: project }, sendAll: () => {}, log: silentLog,
    });
    await tools.propose_plan({ title: 't', plan: '# overwritten' });
    expect(await fs.readFile(victim, 'utf-8')).toBe('original');
  });

  it('truncateOutput does not persist into a symlinked .tool-results dir', async () => {
    await fs.symlink(outside, path.join(project, '.tool-results'));
    const out = await truncateOutput('x'.repeat(50), 10, project);
    expect(await fs.readdir(outside)).toEqual([]);
    expect(out).toContain('OUTPUT TRUNCATED');
  });

  it('saveMemory does not write through a symlinked .codebase parent', async () => {
    await fs.symlink(outside, path.join(project, '.codebase'));
    await expect(saveMemory(project, { type: 'issue', description: 'x', body: 'y' })).rejects.toThrow(/symlink/i);
    expect(await fs.readdir(outside)).toEqual([]);
  });

  it('updateProjectOverview neither reads nor writes a symlinked overview', async () => {
    const memDir = path.join(project, '.codebase', 'memory');
    await fs.mkdir(memDir, { recursive: true });
    const victim = path.join(outside, 'secret.md');
    await fs.writeFile(victim, '---\ntype: x\n---\n\nIntent: HOST-SECRET\n');
    await fs.symlink(victim, path.join(memDir, 'project-overview.md'));
    await expect(updateProjectOverview(project, { originalPrompt: 'build a thing' })).rejects.toThrow(/symlink/i);
    expect(await fs.readFile(victim, 'utf-8')).toContain('HOST-SECRET');
    expect((await fs.lstat(path.join(memDir, 'project-overview.md'))).isSymbolicLink()).toBe(true);
  });

  it('loadMemories ignores a symlinked memory directory', async () => {
    await fs.mkdir(path.join(project, '.codebase'));
    await fs.writeFile(path.join(outside, 'leak.md'), '---\ntype: x\n---\n\nHOST-SECRET\n');
    await fs.symlink(outside, path.join(project, '.codebase', 'memory'));
    expect(await loadMemories(project)).toEqual([]);
  });

  it('writeFileNoFollow writes normal files and rejects traversal', async () => {
    await writeFileNoFollow(project, 'a/b/c.txt', 'ok');
    expect(await fs.readFile(path.join(project, 'a', 'b', 'c.txt'), 'utf-8')).toBe('ok');
    await expect(writeFileNoFollow(project, '../outside/x.txt', 'no')).rejects.toThrow();
    await expect(writeFileNoFollow(project, path.join(outside, 'x.txt'), 'no')).rejects.toThrow();
    expect(await fs.readdir(outside)).toEqual([]);
  });
});
