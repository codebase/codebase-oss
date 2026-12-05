import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  PLATFORM_NOTES_END,
  PLATFORM_NOTES_START,
  mergeAgentsMd,
  writeAgentsMd,
} from '../ws/agentsmd.js';
import { _resetBackendCapabilityForTests, ensureBackendCapability, markBackendUnavailable } from '../lib/backendCapability.js';

vi.mock('../services/discordAlerts.js', () => ({
  sendOpsAlert: vi.fn(async () => ({ sent: true })),
  resolveOpsAlert: vi.fn(async () => ({ sent: true })),
}));

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scaffolding');

let dir: string;

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'agents-notes-')));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function withScaffold(id: string) {
  await fs.mkdir(path.join(dir, '.codebase'), { recursive: true });
  await fs.copyFile(
    path.join(SCAFFOLDS, id, '.codebase', 'scaffold-manifest.json'),
    path.join(dir, '.codebase', 'scaffold-manifest.json'),
  );
  const agents = await fs.readFile(path.join(SCAFFOLDS, id, 'AGENTS.md'), 'utf-8').catch(() => '');
  if (agents) await fs.writeFile(path.join(dir, 'AGENTS.md'), agents);
  return agents;
}

const read = () => fs.readFile(path.join(dir, 'AGENTS.md'), 'utf-8');

describe('AGENTS.md platform notes', () => {
  it('append to the scaffold contract and refresh only their own section', async () => {
    const contract = await withScaffold('scaffold-base');
    expect(contract).not.toBe('');
    await writeAgentsMd({ projectDir: dir, originalPrompt: 'A reaction game for my class' });
    const first = await read();
    expect(first.startsWith(contract.trimEnd())).toBe(true);
    expect(first).toContain(PLATFORM_NOTES_START);
    expect(first).toContain('A reaction game for my class');

    await writeAgentsMd({ projectDir: dir, originalPrompt: 'A reaction game, now with levels' });
    const second = await read();
    expect(second.startsWith(contract.trimEnd())).toBe(true);
    expect(second.split(PLATFORM_NOTES_START)).toHaveLength(2);
    expect(second).toContain('now with levels');
    expect(second).not.toContain('A reaction game for my class');
  });

  it('replace a file the platform used to overwrite wholesale', () => {
    const legacy = '# Agent Instructions\n\nYou are a developer building a web project. Write production-quality...\n';
    const merged = mergeAgentsMd(legacy, '## Platform notes\n- x');
    expect(merged).toBe(`# Agent Instructions\n\n${PLATFORM_NOTES_START}\n## Platform notes\n- x\n${PLATFORM_NOTES_END}\n`);
  });

  it('state what the sandbox allows instead of promising any package and open network', async () => {
    await withScaffold('scaffold-vanilla');
    await writeAgentsMd({ projectDir: dir, originalPrompt: 'A tip calculator' });
    const text = await read();
    expect(text).not.toMatch(/Full bash/);
    expect(text).not.toMatch(/\*\*Network\*\*: Enabled/);
    expect(text).not.toMatch(/`npm install` works for installing any packages/);
    expect(text).not.toMatch(/prefer `rg`/);
    expect(text).toContain('reaches the npm registry only');
    expect(text).toContain('no build step and no npm packages');
  });

  it('name the manifest build and check commands for build scaffolds', async () => {
    await withScaffold('scaffold-react');
    await writeAgentsMd({ projectDir: dir, originalPrompt: 'A tip calculator' });
    const text = await read();
    expect(text).toContain('**Build:** `npm run build`');
    expect(text).toContain('run bare `npm install`');
  });

  it('tell the truth about data when there is no backend', async () => {
    await withScaffold('scaffold-react');
    await writeAgentsMd({ projectDir: dir, originalPrompt: 'A todo app with login' });
    const text = await read();
    expect(text).toContain('persists in this browser only');
    expect(text).not.toContain('enable the backend in the project settings');
  });

  describe('when backend tools are enabled but the app backend is broken', () => {
    const before = { flag: process.env.FEATURE_AI_BACKEND_TOOLS, secret: process.env.CONTROL_PLANE_SECRET };
    beforeEach(() => {
      _resetBackendCapabilityForTests();
      process.env.FEATURE_AI_BACKEND_TOOLS = '1';
      process.env.CONTROL_PLANE_SECRET = 'secret';
    });
    afterEach(() => {
      _resetBackendCapabilityForTests();
      if (before.flag === undefined) delete process.env.FEATURE_AI_BACKEND_TOOLS;
      else process.env.FEATURE_AI_BACKEND_TOOLS = before.flag;
      if (before.secret === undefined) delete process.env.CONTROL_PLANE_SECRET;
      else process.env.CONTROL_PLANE_SECRET = before.secret;
    });

    it('stores data in the browser instead of promising backend tools', async () => {
      markBackendUnavailable('TrailBase admin table route answered 404');
      await withScaffold('scaffold-react');
      await writeAgentsMd({ projectDir: dir, originalPrompt: 'A recipe-sharing app with search and favorites' });
      const text = await read();
      expect(text).toContain('persists in this browser only');
      expect(text).not.toContain('Use the backend tools');
    });

    it('drops the TrailBase section once this session latched the backend off', async () => {
      markBackendUnavailable('create table failed (404): ');
      await withScaffold('scaffold-react');
      await writeAgentsMd({
        projectDir: dir,
        originalPrompt: 'A recipe-sharing app with search and favorites',
        backendUrl: 'https://codebase.design/app-api/p1',
        backendUnavailable: true,
      });
      const text = await read();
      expect(text).not.toContain('Backend API (TrailBase)');
      expect(text).toContain('persists in this browser only');
    });

    it('restores the TrailBase section for the next build once the platform has recovered', async () => {
      await withScaffold('scaffold-react');
      // Latched by an earlier build; the process verdict has since expired
      // (reset in beforeEach) and the next probe finds the admin route back.
      await ensureBackendCapability({ probe: async () => ({ usable: true, reason: 'test' }) });
      const session = {
        projectDir: dir,
        originalPrompt: 'A recipe-sharing app with search and favorites',
        backendUrl: 'https://codebase.design/app-api/p1',
        backendUnavailable: true as boolean | undefined,
      };
      await writeAgentsMd(session);
      const text = await read();
      expect(text).toContain('Backend API (TrailBase)');
      expect(session.backendUnavailable).toBeUndefined();
    });
  });
});
