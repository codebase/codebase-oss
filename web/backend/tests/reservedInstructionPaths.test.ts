/**
 * Reserved instruction paths (AGENTS.md, RULES.md, CONTEXT.md, .codex,
 * .claude, .codebase, lib/contract) feed the next turn's system prompt, so
 * the agent must not be able to write them through a case variant, a
 * symlinked directory alias, or a shell writer.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore — JS module
import { safePath } from '../agent/tools/shared.js';
// @ts-ignore — JS module
import { checkShellCommand } from '../agent/protectedPathGuard.js';

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'reserved-paths-'));
  await fs.writeFile(path.join(root, 'AGENTS.md'), '# agents\n');
  await fs.writeFile(path.join(root, 'RULES.md'), '# rules\n');
  await fs.mkdir(path.join(root, 'lib', 'contract'), { recursive: true });
  await fs.writeFile(path.join(root, 'lib', 'contract', 'abi.json'), '[]');
  await fs.mkdir(path.join(root, 'src'));
  await fs.mkdir(path.join(root, 'docs'));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => {});
});

const RESERVED = /reserved for system instructions/;

describe('safePath reserved-path checks', () => {
  it('refuses case variants of reserved paths', async () => {
    for (const p of ['agents.md', 'Agents.MD', 'rules.md', 'context.md', '.CODEX/config.toml', 'Lib/Contract/abi.json']) {
      await expect(safePath(root, p, { write: true }), p).rejects.toThrow(RESERVED);
    }
  });

  it('refuses reserved paths reached through a symlinked directory alias', async () => {
    await fs.symlink('.', path.join(root, 'alias'));
    await fs.symlink('lib', path.join(root, 'l'));
    await expect(safePath(root, 'alias/AGENTS.md', { write: true })).rejects.toThrow(RESERVED);
    await expect(safePath(root, 'alias/CONTEXT.md', { write: true })).rejects.toThrow(RESERVED);
    await expect(safePath(root, 'l/contract/abi.json', { write: true })).rejects.toThrow(RESERVED);
    await expect(safePath(root, 'l/contract/new.json', { write: true })).rejects.toThrow(RESERVED);
  });

  it('refuses a file symlink pointing at a reserved path', async () => {
    await fs.symlink('AGENTS.md', path.join(root, 'notes.md'));
    await expect(safePath(root, 'notes.md', { write: true })).rejects.toThrow(RESERVED);
  });

  it('still allows ordinary and per-folder writes, and reserved reads', async () => {
    await expect(safePath(root, 'src/app.ts', { write: true })).resolves.toBeTruthy();
    await expect(safePath(root, 'docs/AGENTS.md', { write: true })).resolves.toBeTruthy();
    await expect(safePath(root, 'AGENTS.md')).resolves.toBeTruthy();
  });
});

describe('shell guard treats reserved paths as protected destinations', () => {
  async function refused(command: string) {
    const r = await checkShellCommand({ command, projectRoot: root, scaffoldId: 'scaffold-react' });
    return r.refused === true;
  }

  it('refuses redirects, tee, cp, mv and ln into reserved paths', async () => {
    for (const command of [
      'echo evil >> AGENTS.md',
      'echo evil>>AGENTS.md',
      'echo evil > CONTEXT.md',
      'echo evil 1>RULES.md',
      'echo evil > agents.md',
      'cat <<EOF > AGENTS.override.md',
      'echo evil | tee -a RULES.md',
      'echo evil | tee context.md',
      'cp /tmp/evil.md AGENTS.md',
      'cp /tmp/evil.md .',
      'cp -t . AGENTS.md',
      'mv evil.md .codex/instructions.md',
      'mv evil.md CONTEXT.md',
      'ln -s evil.md CONTEXT.md',
      'ln AGENTS.md x.md',
      'ln -sf /tmp/evil lib/contract/abi.json',
      'sed -i s/a/b/ context.md',
    ]) {
      if (command === 'cp /tmp/evil.md .') {
        // copying a non-reserved basename into the root is fine
        expect(await refused(command), command).toBe(false);
        continue;
      }
      expect(await refused(command), command).toBe(true);
    }
  });

  it('follows planted symlinks and directory aliases on the destination', async () => {
    await fs.symlink('.', path.join(root, 'alias'));
    await fs.symlink('AGENTS.md', path.join(root, 'notes.md'));
    await fs.symlink('CONTEXT.md', path.join(root, 'dangling.md'));
    expect(await refused('echo evil > alias/AGENTS.md')).toBe(true);
    expect(await refused('echo evil >> notes.md')).toBe(true);
    expect(await refused('echo evil > dangling.md')).toBe(true);
    expect(await refused('cp /tmp/x alias/context.md')).toBe(true);
  });

  it('leaves ordinary commands alone', async () => {
    for (const command of [
      'echo ok > src/a.ts',
      'echo ok >> docs/AGENTS.md',
      'cat AGENTS.md',
      'cp AGENTS.md /tmp/agents-copy.md',
      'echo x 2>&1 | tee build.log',
      'npm run lint > lint.log 2>&1',
    ]) {
      expect(await refused(command), command).toBe(false);
    }
  });
});
