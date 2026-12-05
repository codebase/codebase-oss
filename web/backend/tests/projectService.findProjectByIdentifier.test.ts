import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

import { ProjectService } from '../services/projectService.js';

let service: ProjectService;
let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-project-lookup-'));
  service = new ProjectService();
  service.baseOutputDir = tempDir;
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

async function writeProjectMetadata(projectDir: string, metadata: Record<string, unknown>) {
  await fs.mkdir(projectDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDir, '.codebase-metadata.json'),
    JSON.stringify(metadata),
    'utf-8',
  );
}

describe('findProjectByIdentifier', () => {
  it('finds a project by shareable UUID and caches all aliases', async () => {
    const projectDir = path.join(tempDir, 'user-1', 'test-project-abc123ef');
    const metadata = {
      id: 'abc123ef',
      uuid: '9d63648f-4d3d-4dac-bb60-59a0238e98fb',
      sessionId: 'session-1',
      fullName: 'test-project-abc123ef',
      displayName: 'Test Project abc123ef',
      path: '/stale/path/from/metadata',
      createdAt: '2026-05-03T00:00:00.000Z',
      metadata: { scaffoldId: 'scaffold-react' },
    };
    await writeProjectMetadata(projectDir, metadata);

    const project = await service.findProjectByIdentifier(metadata.uuid, { timeoutMs: 1_000 });

    expect(project).toMatchObject({
      id: metadata.id,
      uuid: metadata.uuid,
      sessionId: metadata.sessionId,
      path: projectDir,
      type: 'built-frontend',
    });
    expect(service.getProjectById(metadata.id)).toBe(project);
    expect(service.getProjectById(metadata.uuid)).toBe(project);
    expect(service.getProjectById(metadata.sessionId)).toBe(project);
    expect(service.getProjectById(metadata.fullName)).toBe(project);
    expect(service.getProjectById(metadata.displayName)).toBe(project);
  });

  it('finds the storage project id shown by the CLI', async () => {
    const listedId = 'polished-incident-dashboard-37f10fab';
    const projectDir = path.join(tempDir, 'user-1', listedId);
    await writeProjectMetadata(projectDir, {
      id: '37f10fab',
      fullName: listedId,
      userId: 'user-1',
      sessionId: 'session-1',
      createdAt: '2026-05-03T00:00:00.000Z',
    });

    const project = await service.findProjectByIdentifier(listedId, { timeoutMs: 1_000 });

    expect(project).toMatchObject({ id: '37f10fab', fullName: listedId, userId: 'user-1' });
  });

  it('returns null when no matching project exists', async () => {
    const projectDir = path.join(tempDir, 'user-1', 'other-project-deadbeef');
    await writeProjectMetadata(projectDir, {
      id: 'deadbeef',
      uuid: '8e6a1f0e-1384-4c25-97dd-0859c4ed0b05',
      sessionId: 'session-other',
      createdAt: '2026-05-03T00:00:00.000Z',
    });

    await expect(
      service.findProjectByIdentifier('missing-project', { timeoutMs: 1_000 }),
    ).resolves.toBeNull();
  });
});
