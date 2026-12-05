/**
 * list_files globs must stay inside the project root: absolute patterns,
 * `..` segments and symlinked directories must not enumerate the host.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore — JS module
import { createToolHandlers } from '../agent/toolHandlers.js';

let base: string;
let project: string;
let outside: string;
let handlers: any;

beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'list-glob-')));
  project = path.join(base, 'a', 'project');
  outside = path.join(base, 'outside');
  await fs.mkdir(path.join(project, 'src'), { recursive: true });
  await fs.mkdir(outside);
  await fs.writeFile(path.join(project, 'src', 'app.ts'), 'x');
  await fs.writeFile(path.join(outside, 'host-secret.txt'), 'x');
  await fs.writeFile(path.join(base, 'a', 'sibling-secret.txt'), 'x');
  handlers = createToolHandlers(project, { sessionId: 's', projectId: 'p' });
});

afterEach(async () => {
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
});

describe('list_files glob containment', () => {
  it('rejects absolute patterns', async () => {
    const out = await handlers.list_files({ pattern: '/etc/*' });
    expect(out).toMatch(/^Error/);
    expect(out).not.toContain('passwd');
    const out2 = await handlers.list_files({ pattern: `${outside}/*` });
    expect(out2).toMatch(/^Error/);
    expect(out2).not.toContain('host-secret');
  });

  it('rejects parent-directory segments', async () => {
    for (const pattern of ['../../*', '../*', 'src/../../*', '**/../../*']) {
      const out = await handlers.list_files({ pattern });
      expect(out, pattern).toMatch(/^Error/);
      expect(out, pattern).not.toContain('sibling-secret');
    }
  });

  it('does not enumerate through a symlinked directory', async () => {
    await fs.symlink(outside, path.join(project, 'escape'));
    const out = await handlers.list_files({ pattern: 'escape/*' });
    expect(out).not.toContain('host-secret');
    const out2 = await handlers.list_files({ pattern: '**/*.txt' });
    expect(out2).not.toContain('host-secret');
  });

  it('still lists project files', async () => {
    const out = await handlers.list_files({ pattern: '**/*.ts' });
    expect(out).toContain('src/app.ts');
  });
});
