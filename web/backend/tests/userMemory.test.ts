/**
 * Per-user memory — preferences that follow a user across projects.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
// @ts-ignore — JS module
import { saveUserMemory, loadUserMemories, buildUserMemoryContext } from '../agent/memoryManager.js';

const UID = 'vitest-mem-user';
const dir = path.resolve(process.cwd(), 'data', 'user-memory', UID);

afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); });

describe('user memory', () => {
  it('saves and loads a preference', async () => {
    await saveUserMemory(UID, { type: 'preference', description: 'ui-style', body: 'Dark, minimal, Inter font.' });
    const mems = await loadUserMemories(UID);
    expect(mems).toHaveLength(1);
    expect(mems[0].body).toContain('Inter');
    expect(mems[0].type).toBe('preference');
  });

  it('updates in place by description (no near-duplicates)', async () => {
    await saveUserMemory(UID, { type: 'preference', description: 'ui-style', body: 'v1' });
    await saveUserMemory(UID, { type: 'preference', description: 'ui-style', body: 'v2 refined' });
    const mems = await loadUserMemories(UID);
    expect(mems).toHaveLength(1);
    expect(mems[0].body).toBe('v2 refined');
  });

  it('builds an injectable prompt section', async () => {
    await saveUserMemory(UID, { type: 'preference', description: 'fonts', body: 'Always Inter.' });
    const ctx = await buildUserMemoryContext(UID);
    expect(ctx).toContain('What I know about this user');
    expect(ctx).toContain('Inter');
  });

  it('no-ops cleanly with no userId or no memories', async () => {
    expect(await saveUserMemory('', { type: 'preference', description: 'x', body: 'y' })).toBeNull();
    expect(await buildUserMemoryContext('nonexistent-user-xyz')).toBeNull();
  });
});
