import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { buildSystemPrompt } from '../agent/systemPrompt.js';
import { composeSystemPrompt } from '../agent/prompts/system.js';
import { prepareConversation } from '../agent/nativeStream/conversationSetup.js';
import { ConversationManager } from '../agent/conversationManager.js';

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'turn-scope-')));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const LUXURY = 'an ecommerce store for luxury watches';

describe('turn scope', () => {
  it('no longer tells every build to do only exactly what was asked', () => {
    expect(composeSystemPrompt()).not.toContain('Do exactly what was asked.');
  });

  it('asks first builds for the core experience within a budget', async () => {
    const prompt = await buildSystemPrompt({ projectRoot: root, scaffoldId: 'scaffold-react', userPrompt: LUXURY, backendToolsAvailable: false });
    expect(prompt).toContain('## This turn: first build — ship the core experience');
    expect(prompt).toContain('at most 12 files and about 1500 lines');
    expect(prompt).toContain('**Realistic seed data.**');
    expect(prompt).toContain('Empty, loading, and error states');
    expect(prompt).toContain('**A real name and identity.**');
    expect(prompt).not.toContain('## This turn: follow-up');
  });

  it('keeps follow-ups to exactly what was asked', async () => {
    const prompt = await buildSystemPrompt({ projectRoot: root, scaffoldId: 'scaffold-react', userPrompt: LUXURY, isFollowUp: true, backendToolsAvailable: false });
    expect(prompt).toContain('## This turn: follow-up — change only what was asked');
    expect(prompt).toContain('**Do exactly what was asked.**');
    expect(prompt).not.toContain('ship the core experience');
  });

  it('tells direct-build follow-ups they have no shell and that the platform verifies', async () => {
    for (const scaffoldId of ['scaffold-vanilla', 'scaffold-react']) {
      const prompt = await buildSystemPrompt({ projectRoot: root, scaffoldId, userPrompt: LUXURY, isFollowUp: true, backendToolsAvailable: false });
      expect(prompt).toContain('**No shell this turn.**');
      expect(prompt).toContain('do not mention the missing shell to the owner');
    }
    const game = await buildSystemPrompt({ projectRoot: root, scaffoldId: 'scaffold-3d-arena', userPrompt: LUXURY, isFollowUp: true, backendToolsAvailable: false });
    expect(game).not.toContain('No shell this turn');
    const first = await buildSystemPrompt({ projectRoot: root, scaffoldId: 'scaffold-vanilla', userPrompt: LUXURY, isFollowUp: false, backendToolsAvailable: false });
    expect(first).not.toContain('No shell this turn');
  });

  it('leaves game first builds to their own bounded rules', async () => {
    const prompt = await buildSystemPrompt({ projectRoot: root, scaffoldId: 'scaffold-game', userPrompt: 'a frog platformer', backendToolsAvailable: false });
    expect(prompt).not.toContain('ship the core experience');
  });
});

describe('design director placement', () => {
  it('runs on a first build from the raw owner request', async () => {
    const prompt = await buildSystemPrompt({
      projectRoot: root,
      scaffoldId: 'scaffold-react',
      userPrompt: 'Build this project. Follow the approved plan exactly.\n\nOriginal request: "..."',
      originalPrompt: LUXURY,
      backendToolsAvailable: false,
    });
    expect(prompt).toContain('## Design direction (industry-matched)');
  });

  it('never runs on a follow-up, even when the enriched prompt matches', async () => {
    const prompt = await buildSystemPrompt({
      projectRoot: root,
      scaffoldId: 'scaffold-react',
      userPrompt: `Change the footer text.\n\n<project source>\n${LUXURY}\n</project source>`,
      originalPrompt: LUXURY,
      isFollowUp: true,
      backendToolsAvailable: false,
    });
    expect(prompt).not.toContain('## Design direction');
  });

  it('prepareConversation tells the prompt builder which kind of turn this is', async () => {
    const session: any = {
      sessionId: 's1',
      scaffoldId: 'scaffold-react',
      originalPrompt: LUXURY,
      conversation: new ConversationManager({ contextWindow: 100_000 }),
    };
    const log = { warn: vi.fn(), info: vi.fn() };
    const first = await prepareConversation({ prompt: 'Build this project.', session, projectDir: root, isFollowUp: false, sendAll: vi.fn(), log });
    expect(first.messages[0].content).toContain('## Design direction (industry-matched)');
    const next = await prepareConversation({ prompt: `Tweak the footer. ${LUXURY}`, session, projectDir: root, isFollowUp: true, sendAll: vi.fn(), log });
    expect(next.messages[0].content).toContain('## This turn: follow-up');
    expect(next.messages[0].content).not.toContain('## Design direction');
  });
});
