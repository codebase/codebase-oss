import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  OWNER_CONTEXT_MARKER,
  buildOwnerContextSection,
  mergeProjectContext,
  writeOwnerProjectContext,
} from '../agent/projectContext.js';
import { buildSystemPrompt } from '../agent/systemPrompt.js';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scaffolding');

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'project-context-')));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('scaffold CONTEXT.md files', () => {
  it('carry no platform brand defaults', async () => {
    const dirs = (await fs.readdir(SCAFFOLDS)).filter((d) => d.startsWith('scaffold-'));
    for (const dir of dirs) {
      const file = path.join(SCAFFOLDS, dir, 'CONTEXT.md');
      const text = await fs.readFile(file, 'utf-8').catch(() => '');
      expect(text, dir).not.toMatch(/Default brand/i);
      expect(text, dir).not.toContain('CodeBase blue');
      expect(text, dir).not.toMatch(/Brand: `CodeBase`/);
    }
  });
});

describe('buildOwnerContextSection', () => {
  it('leads with the owner request and asks for an invented brand when none is named', () => {
    const out = buildOwnerContextSection({
      prompt: 'A booking app for my dog grooming salon',
      qaHistory: [{ questionText: 'Style?', answer: { label: 'Playful' } }],
    });
    expect(out.startsWith('# Project Context')).toBe(true);
    expect(out).toContain(OWNER_CONTEXT_MARKER);
    expect(out).toContain('A booking app for my dog grooming salon');
    expect(out).toContain('- Style? Playful');
    expect(out).toContain('If the owner named no brand, invent a short, fitting name');
    expect(out).not.toContain('CodeBase');
  });
});

describe('writeOwnerProjectContext', () => {
  it('puts the owner section first and keeps the scaffold notes after it', async () => {
    const scaffold = await fs.readFile(path.join(SCAFFOLDS, 'scaffold-react', 'CONTEXT.md'), 'utf-8');
    await fs.writeFile(path.join(root, 'CONTEXT.md'), scaffold);
    expect(await writeOwnerProjectContext(root, { prompt: 'Recipe box for my grandma' })).toBe(true);
    const out = await fs.readFile(path.join(root, 'CONTEXT.md'), 'utf-8');
    expect(out.indexOf('Recipe box for my grandma')).toBeLessThan(out.indexOf('# Scaffold notes (technical)'));
    expect(out).toContain('## Tech decisions already made');
    expect(out.match(/^# Project Context$/gm)).toHaveLength(1);
  });

  it('is idempotent once the owner section exists', async () => {
    await writeOwnerProjectContext(root, { prompt: 'First request' });
    expect(await writeOwnerProjectContext(root, { prompt: 'Second request' })).toBe(false);
    const out = await fs.readFile(path.join(root, 'CONTEXT.md'), 'utf-8');
    expect(out).toContain('First request');
    expect(out).not.toContain('Second request');
  });

  it('reaches the system prompt as owner-written context', async () => {
    await fs.writeFile(path.join(root, 'CONTEXT.md'), mergeProjectContext(
      buildOwnerContextSection({ prompt: 'Tide tables for surfers' }),
      '# Project Context\n\n> note\n\n## Tech decisions already made\n- Vite\n',
    ));
    const prompt = await buildSystemPrompt({ projectRoot: root, backendToolsAvailable: false });
    const section = prompt.slice(prompt.indexOf('## Project Context (User-Defined)'));
    expect(section).toContain('Tide tables for surfers');
    expect(section.indexOf('Tide tables for surfers')).toBeLessThan(section.indexOf('- Vite'));
  });
});
