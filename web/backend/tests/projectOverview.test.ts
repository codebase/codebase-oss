/**
 * Rolling project overview — one signal-rich memory per project, not a build-log per build.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore — JS module
import { updateProjectOverview, loadMemories } from '../agent/memoryManager.js';

let dir: string;
afterEach(async () => { if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); });

async function tmp() {
  dir = path.join(os.tmpdir(), `overview-${process.pid}-${Math.floor(performance.now())}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

describe('project overview', () => {
  it('writes a single rolling file across builds (no per-build pile-up)', async () => {
    const p = await tmp();
    await updateProjectOverview(p, { originalPrompt: 'a todo app', files: [{ name: 'app.tsx' }], isFollowUp: false });
    await updateProjectOverview(p, { originalPrompt: 'a todo app', files: [{ name: 'app.tsx' }], isFollowUp: true, followUpPrompt: 'add dark mode' });
    await updateProjectOverview(p, { originalPrompt: 'a todo app', files: [{ name: 'app.tsx' }], isFollowUp: true, followUpPrompt: 'add filters' });

    const memFiles = await fs.readdir(path.join(p, '.codebase/memory'));
    expect(memFiles).toEqual(['project-overview.md']);
  });

  it('preserves intent and accumulates recent changes', async () => {
    const p = await tmp();
    await updateProjectOverview(p, { originalPrompt: 'a budgeting tool', files: [{ name: 'app.tsx' }], isFollowUp: false });
    await updateProjectOverview(p, { originalPrompt: 'IGNORED on follow-up', files: [{ name: 'app.tsx' }], isFollowUp: true, followUpPrompt: 'add charts' });

    const [mem] = await loadMemories(p);
    expect(mem.body).toContain('Intent: a budgeting tool');
    expect(mem.body).toContain('Built: a budgeting tool');
    expect(mem.body).toContain('Changed: add charts');
    expect(mem.body).not.toContain('IGNORED on follow-up');
  });

  it('caps recent changes to the last 6', async () => {
    const p = await tmp();
    await updateProjectOverview(p, { originalPrompt: 'app', files: [{ name: 'a.tsx' }], isFollowUp: false });
    for (let i = 0; i < 8; i++) {
      await updateProjectOverview(p, { originalPrompt: 'app', files: [{ name: 'a.tsx' }], isFollowUp: true, followUpPrompt: `change ${i}` });
    }
    const [mem] = await loadMemories(p);
    const bullets = mem.body.split('\n').filter((l: string) => l.startsWith('- '));
    expect(bullets.length).toBe(6);
    expect(mem.body).toContain('change 7');
    expect(mem.body).not.toContain('change 0');
  });
});
