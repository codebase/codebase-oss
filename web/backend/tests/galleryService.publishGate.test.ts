/**
 * Integration test: gallery publish gate (Q-22)
 *
 * Verifies publishProject rejects a seeded payload containing a hardcoded
 * AWS access key via the SAST scanner pre-check, before any Convex mutation
 * or snapshot copy runs.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';

// Mock Convex client so publish never touches the network.
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => null),
  convexMutation: vi.fn(async () => ({})),
}));

describe('publishProject — SAST critical blocks publish', () => {
  let tmpRoot: string;
  let projectDir: string;
  const userId = 'u-test';
  const projectId = 'p-seeded';

  beforeAll(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sast-gate-'));
    projectDir = path.join(tmpRoot, 'generated-projects', userId, projectId);
    await fs.ensureDir(projectDir);
    // Seed a file with a hardcoded AWS key — must trip sastScanner critical.
    await fs.writeFile(
      path.join(projectDir, 'src.js'),
      `export const aws = "AKIAABCDEFGHIJKLMNOP";\n`,
      'utf-8',
    );
  });

  afterAll(async () => {
    await fs.remove(tmpRoot);
  });

  it('rejects a publish whose source files contain a hardcoded AWS key', async () => {
    const { publishProject } = await import('../services/galleryService.js');
    const { projectService } = await import('../services/projectService.js');

    // Stub projectService.getProject to return our seeded dir.
    const spy = vi.spyOn(projectService, 'getProject').mockResolvedValue({
      id: projectId,
      name: 'seeded',
      path: projectDir,
    } as any);

    await expect(
      publishProject(userId, projectId, { title: 'x', description: 'y', tags: [] }),
    ).rejects.toMatchObject({ code: 'sast_critical_findings' });

    spy.mockRestore();
  });
});
