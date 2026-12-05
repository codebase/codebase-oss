import { afterEach, describe, expect, it } from 'vitest';
import { access, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// @ts-expect-error plain JavaScript module
import {
  CURRENT_PREVIEW_READY_MESSAGE,
  ensureScaffoldReady,
  STARTER_PREVIEW_READY_MESSAGE,
  getBaselinePreviewReadyMessage,
  hasClonedScaffoldManifest,
  shouldReuseExistingScaffold,
} from '../agent/nativeStream/buildPreparation.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('initial scaffold readiness', () => {
  it('labels the baseline as a starter rather than the requested app', () => {
    expect(STARTER_PREVIEW_READY_MESSAGE).toBe(
      'Starter preview ready — your app is being built now…',
    );
    expect(getBaselinePreviewReadyMessage(false)).toBe(STARTER_PREVIEW_READY_MESSAGE);
  });

  it('labels a follow-up baseline as the current app rather than a starter', () => {
    expect(CURRENT_PREVIEW_READY_MESSAGE).toBe(
      'Current app preview ready — applying your changes now…',
    );
    expect(getBaselinePreviewReadyMessage(true)).toBe(CURRENT_PREVIEW_READY_MESSAGE);
  });

  it('does not treat metadata alone as a cloned scaffold on an initial build', () => {
    expect(shouldReuseExistingScaffold({
      scaffoldId: 'scaffold-react',
      isFollowUp: false,
      manifestPresent: false,
    })).toBe(false);
  });

  it('reuses a manifest-backed initial scaffold and preserves legacy follow-ups', () => {
    expect(shouldReuseExistingScaffold({
      scaffoldId: 'scaffold-react',
      isFollowUp: false,
      manifestPresent: true,
    })).toBe(true);
    expect(shouldReuseExistingScaffold({
      scaffoldId: 'scaffold-react',
      isFollowUp: true,
      manifestPresent: false,
    })).toBe(true);
  });

  it('detects the cloned manifest rather than trusting project metadata', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'codebase-scaffold-ready-'));
    tempDirs.push(projectDir);
    await writeFile(
      path.join(projectDir, '.codebase-metadata.json'),
      JSON.stringify({ scaffoldId: 'scaffold-react' }),
    );

    expect(await hasClonedScaffoldManifest(projectDir)).toBe(false);
    await mkdir(path.join(projectDir, '.codebase'), { recursive: true });
    await writeFile(
      path.join(projectDir, '.codebase', 'scaffold-manifest.json'),
      JSON.stringify({ scaffoldId: 'scaffold-react' }),
    );
    expect(await hasClonedScaffoldManifest(projectDir)).toBe(true);
  });

  it('gives a reused web scaffold the neutral image placeholder file', async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), 'codebase-scaffold-ready-'));
    tempDirs.push(projectDir);
    await writeFile(
      path.join(projectDir, '.codebase-metadata.json'),
      JSON.stringify({ scaffoldId: 'scaffold-react' }),
    );
    await mkdir(path.join(projectDir, '.codebase'), { recursive: true });
    await writeFile(
      path.join(projectDir, '.codebase', 'scaffold-manifest.json'),
      JSON.stringify({ scaffoldId: 'scaffold-react' }),
    );
    const log = { info() {}, warn() {}, error() {} };
    await ensureScaffoldReady({
      session: {},
      projectId: 'p1',
      projectDir,
      isFollowUp: true,
      sendAll() {},
      log,
    });
    await expect(access(path.join(projectDir, 'public/images/placeholder.svg'))).resolves.toBeUndefined();
  });
});
