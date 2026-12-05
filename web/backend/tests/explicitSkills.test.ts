import { describe, expect, it, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// @ts-ignore - JS module without type declarations
import {
  loadSkills,
  resolveExplicitSkills,
  MAX_EXPLICIT_SKILLS,
} from '../agent/skills/loader.js';
// @ts-ignore - JS module without type declarations
import { buildSystemPrompt, resetInstructionHash } from '../agent/systemPrompt.js';
// @ts-ignore - JS module without type declarations
import { prepareConversation } from '../agent/nativeStream/conversationSetup.js';
// @ts-ignore - JS module without type declarations
import { ConversationManager } from '../agent/conversationManager.js';

/**
 * Explicit skills: the user attaches skills to a message from the prompt-bar
 * picker. They must reach the system prompt regardless of the auto-match
 * rollout flag, must survive a stale or hostile selection, and must be
 * re-applied when the selection changes mid-session.
 */

const catalog: { name: string; description: string }[] = loadSkills();
const skillNames = catalog.map((s) => s.name);

describe('resolveExplicitSkills', () => {
  it('resolves picked names to catalog records', () => {
    const resolved = resolveExplicitSkills([skillNames[0]]);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].name).toBe(skillNames[0]);
    expect(typeof resolved[0].body).toBe('string');
  });

  it('preserves the order the user picked', () => {
    const picked = [skillNames[2], skillNames[0]];
    expect(resolveExplicitSkills(picked).map((s: any) => s.name)).toEqual(picked);
  });

  it('drops unknown names instead of failing the turn', () => {
    // A picker selection can outlive the skill it points at (catalog edit,
    // deploy skew). That must degrade to "fewer skills", never an error.
    const resolved = resolveExplicitSkills(['definitely-not-a-real-skill', skillNames[0]]);
    expect(resolved.map((s: any) => s.name)).toEqual([skillNames[0]]);
  });

  it('collapses duplicates', () => {
    const resolved = resolveExplicitSkills([skillNames[0], skillNames[0]]);
    expect(resolved).toHaveLength(1);
  });

  it('clamps to MAX_EXPLICIT_SKILLS even when the client sends more', () => {
    // The cap is a context budget, so the server enforces it independently
    // of whatever the picker allowed.
    const resolved = resolveExplicitSkills(skillNames.slice(0, MAX_EXPLICIT_SKILLS + 4));
    expect(resolved).toHaveLength(MAX_EXPLICIT_SKILLS);
  });

  it('returns empty for absent, empty, and non-string input', () => {
    expect(resolveExplicitSkills(undefined)).toEqual([]);
    expect(resolveExplicitSkills([])).toEqual([]);
    expect(resolveExplicitSkills('not-an-array' as any)).toEqual([]);
    expect(resolveExplicitSkills([null, 42, {}] as any)).toEqual([]);
  });
});

describe('buildSystemPrompt — explicit skills', () => {
  let tmpRoot: string;
  const priorFlag = process.env.SKILLS_AUTOMATCH_ENABLED;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'polyvibe-explicit-skills-'));
  });

  afterEach(() => {
    if (priorFlag === undefined) delete process.env.SKILLS_AUTOMATCH_ENABLED;
    else process.env.SKILLS_AUTOMATCH_ENABLED = priorFlag;
  });

  afterAll(() => {
    resetInstructionHash(tmpRoot);
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
  });

  it('injects the skill body when the user attached it', async () => {
    const skill = catalog[0];
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
      explicitSkills: [skill.name],
    });

    expect(prompt).toContain('## Active Skills');
    expect(prompt).toContain(`### Skill: ${skill.name}`);
  });

  it('is NOT gated behind SKILLS_AUTOMATCH_ENABLED', async () => {
    // An explicit pick is unambiguous intent; the rollout flag only ever
    // guarded the keyword matcher's guesses.
    delete process.env.SKILLS_AUTOMATCH_ENABLED;
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
      explicitSkills: [catalog[0].name],
    });
    expect(prompt).toContain(`### Skill: ${catalog[0].name}`);
  });

  it('omits the section entirely when nothing is attached and auto-match is off', async () => {
    delete process.env.SKILLS_AUTOMATCH_ENABLED;
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
      userPrompt: 'build me a landing page for a coffee shop',
    });
    expect(prompt).not.toContain('## Active Skills');
  });

  it('an explicit pick suppresses the keyword auto-match', async () => {
    process.env.SKILLS_AUTOMATCH_ENABLED = '1';
    // A prompt engineered to auto-match landing-page, paired with an explicit
    // pick of something else. The explicit choice must win outright.
    const explicit = catalog.find((s) => s.name !== 'landing-page')!;
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
      userPrompt: 'build a landing page, a marketing landing page with a hero section',
      explicitSkills: [explicit.name],
    });

    expect(prompt).toContain(`### Skill: ${explicit.name}`);
    expect(prompt).not.toContain('### Skill: landing-page');
  });

  it('a fully unresolvable selection falls back to auto-match rather than nothing', async () => {
    process.env.SKILLS_AUTOMATCH_ENABLED = '1';
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
      userPrompt: 'build a landing page, a marketing landing page with a hero section',
      explicitSkills: ['ghost-skill-that-was-deleted'],
    });
    expect(prompt).toContain('## Active Skills');
  });
});

describe('prepareConversation — skill selection changes mid-session', () => {
  let tmpRoot: string;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'polyvibe-skill-rebuild-'));
  });

  afterAll(() => {
    resetInstructionHash(tmpRoot);
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
  });

  function makeSession(explicitSkills: string[]) {
    return {
      sessionId: 'test-session',
      explicitSkills,
      conversation: new ConversationManager({ contextWindow: 128_000 }),
    } as any;
  }

  const noopLog = { warn() {}, info() {} };

  it('re-applies the system prompt when skills are attached after the first turn', async () => {
    // The system prompt is built once per session. Without an explicit
    // invalidation, a skill picked on turn 2 would never reach the model.
    const session = makeSession([]);

    await prepareConversation({
      prompt: 'first message',
      session,
      projectDir: tmpRoot,
      sendAll: () => {},
      log: noopLog,
    });
    expect(session.conversation.messages[0].content).not.toContain('## Active Skills');

    session.explicitSkills = [catalog[0].name];
    await prepareConversation({
      prompt: 'second message',
      session,
      projectDir: tmpRoot,
      sendAll: () => {},
      log: noopLog,
    });

    expect(session.conversation.messages[0].role).toBe('system');
    expect(session.conversation.messages[0].content).toContain(
      `### Skill: ${catalog[0].name}`,
    );
  });

  it('drops the skill body again once the user clears the picker', async () => {
    const session = makeSession([catalog[0].name]);

    await prepareConversation({
      prompt: 'first message',
      session,
      projectDir: tmpRoot,
      sendAll: () => {},
      log: noopLog,
    });
    expect(session.conversation.messages[0].content).toContain(
      `### Skill: ${catalog[0].name}`,
    );

    session.explicitSkills = [];
    await prepareConversation({
      prompt: 'second message',
      session,
      projectDir: tmpRoot,
      sendAll: () => {},
      log: noopLog,
    });

    expect(session.conversation.messages[0].content).not.toContain(
      `### Skill: ${catalog[0].name}`,
    );
  });

  it('keeps exactly one system message across rebuilds', async () => {
    const session = makeSession([]);
    for (const sel of [[], [catalog[0].name], [catalog[1].name], []]) {
      session.explicitSkills = sel;
      await prepareConversation({
        prompt: 'msg',
        session,
        projectDir: tmpRoot,
        sendAll: () => {},
        log: noopLog,
      });
    }
    const systemCount = session.conversation.messages.filter(
      (m: any) => m.role === 'system',
    ).length;
    expect(systemCount).toBe(1);
  });

  it('starts follow-ups without replaying the prior agent tool transcript', async () => {
    const session = makeSession([]);
    const previous = session.conversation;
    previous.setSystemPrompt('old system prompt');
    previous.addMessage({ role: 'user', content: 'old customer request' });
    previous.addMessage({
      role: 'assistant',
      content: 'old tool narration',
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_file', arguments: '{}' } }],
    });
    previous.addMessage({ role: 'tool', tool_call_id: 'call-1', content: 'x'.repeat(100_000) });
    previous.compactionThreshold = 0.61;
    previous.keepRecentMessages = 5;

    await prepareConversation({
      prompt: 'bounded customer history and current files',
      session,
      projectDir: tmpRoot,
      isFollowUp: true,
      sendAll: () => {},
      log: noopLog,
    });

    expect(session.conversation).not.toBe(previous);
    expect(session.conversation.contextWindow).toBe(previous.contextWindow);
    expect(session.conversation.compactionThreshold).toBe(0.61);
    expect(session.conversation.keepRecentMessages).toBe(5);
    expect(session.conversation.messages).toHaveLength(2);
    expect(session.conversation.messages[0].role).toBe('system');
    expect(session.conversation.messages[1]).toEqual({
      role: 'user',
      content: 'bounded customer history and current files',
    });
    expect(JSON.stringify(session.conversation.messages)).not.toContain('old tool narration');
    expect(JSON.stringify(session.conversation.messages)).not.toContain('old customer request');
  });

  it('does not reset an initial build conversation', async () => {
    const session = makeSession([]);
    const previous = session.conversation;
    await prepareConversation({
      prompt: 'initial build',
      session,
      projectDir: tmpRoot,
      sendAll: () => {},
      log: noopLog,
    });

    expect(session.conversation).toBe(previous);
    expect(session.conversation.messages).toHaveLength(2);
  });
});
