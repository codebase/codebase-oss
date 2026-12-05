import { describe, it, expect } from 'vitest';
// @ts-ignore - JS module without type declarations
import {
  composeSystemPrompt,
  describeSections,
  resolveOptions,
} from '../agent/prompts/system.js';
// @ts-ignore - JS module without type declarations
import { getBaseInstructions } from '../agent/systemPrompt.js';

describe('composeSystemPrompt — parity with legacy BASE_INSTRUCTIONS', () => {
  it('default options reproduce the legacy monolithic prompt byte-for-byte', () => {
    const composed = composeSystemPrompt();
    const legacy: string = getBaseInstructions();
    expect(composed).toBe(legacy);
  });

  it('default options list every section', () => {
    expect(describeSections()).toEqual([
      'identity',
      'platform',
      'tools',
      'thinking',
      'howToWork',
      'scope',
      'codeQuality',
      'safety',
      'imageGen',
      'communication',
    ]);
  });

  it('composer is deterministic — same options produce identical output twice', () => {
    const opts = { mode: 'agent' as const };
    expect(composeSystemPrompt(opts)).toBe(composeSystemPrompt(opts));
  });
});

describe('composeSystemPrompt — toggle paths', () => {
  it('chat mode keeps the identity, tools, and safety sections', () => {
    const chat = composeSystemPrompt({ mode: 'chat' });
    expect(chat).toContain("You are Codebase's build engine");
    expect(chat).toContain('## Tools');
    expect(chat).toContain('## Safety');
    expect(chat).toContain('## Communication');
  });

  it('enableImageGen:false removes both the tool line and the Image Generation section', () => {
    const out = composeSystemPrompt({ enableImageGen: false });
    expect(out).not.toContain('## Image Generation');
    expect(out).not.toContain('**generate_image**');
    expect(describeSections({ enableImageGen: false })).not.toContain('imageGen');
  });

  it('teaches image placeholders that always carry a working local src', () => {
    const out = composeSystemPrompt();
    expect(out).toContain('data-codebase-placeholder-path="public/images/hero.webp"');
    expect(out).toContain('never a bare `<img>` without `src`');
    expect(out).toContain('The platform creates it; do not write or replace it.');
    expect(out).toContain('`/api/placeholder`');
    expect(out).not.toContain('src="assets/hero.webp"');
  });

  it('requires semantic ownership for multi-control create and edit workflows', () => {
    const out = composeSystemPrompt();
    expect(out).toContain('Use a real `<form>` with associated labels and one submit handler');
    expect(out).toContain('accessible `dialog`/`role="dialog"` or a labeled `role="region"`');
    expect(out).toContain('Do not imitate a form with unrelated `<div>` controls');
    expect(out).toContain('one independent state key per form field');
    expect(out).toContain('text, email, telephone, and select values each retain their own input');
    expect(out).toContain('moving between steps does not reset prior values');
    expect(out).toContain('embedded preview pane and mobile viewports');
    expect(out).toContain('primary submit and Cancel/Close actions never sit below the viewport');
    expect(out).toContain('roughly 500px tall');
  });

  it('keeps requested actions reachable from the seeded first screen', () => {
    const out = composeSystemPrompt();
    expect(out).toContain('every requested core action visibly reachable from the seeded first screen');
    expect(out).toContain('empty-state control when the supplied seed data');
  });

  it('requires action-specific accessible controls and associated form labels', () => {
    const out = composeSystemPrompt();
    expect(out).toContain('Every interactive control needs an action-specific accessible name');
    expect(out).toContain('"Increase quantity by 10"');
    expect(out).toContain('never only an icon or bare number');
    expect(out).toContain('matching `for`/`id`');
    expect(out).toContain('nearby sibling text is not a label');
  });

  it('requires final coverage of every named field, filter, and action', () => {
    const out = composeSystemPrompt();
    expect(out).toContain("compare the final source to the user's request");
    expect(out).toContain('Every named data field, filter, and action');
    expect(out).toContain('create, edit, detail, and list surface');
    expect(out).toContain('do not replace requested functionality with optional polish');
  });

  it('enableBulkEdits:false removes the multi_edit bullet but keeps edit_file', () => {
    const out = composeSystemPrompt({ enableBulkEdits: false });
    expect(out).not.toContain('**multi_edit**');
    expect(out).toContain('**edit_file**');
  });

  it('includeThinking:false drops the Thinking section', () => {
    const out = composeSystemPrompt({ includeThinking: false });
    expect(out).not.toContain('## Thinking');
    expect(describeSections({ includeThinking: false })).not.toContain('thinking');
  });
});

describe('resolveOptions', () => {
  it('defaults to agent mode with every section enabled', () => {
    expect(resolveOptions()).toEqual({
      mode: 'agent',
      enableBulkEdits: true,
      enableImageGen: true,
      includeThinking: true,
      scaffoldKind: null,
    });
  });

  it('passes scaffoldKind through untouched', () => {
    expect(resolveOptions({ scaffoldKind: 'convex' }).scaffoldKind).toBe('convex');
  });
});

describe('how-to-work guidance on prose turns', () => {
  it('keeps working notes attached to tool calls instead of standalone replies', () => {
    // GUI audit 2026-09-30: a first build spent nine turns replying in prose.
    const prompt = composeSystemPrompt();
    expect(prompt).not.toContain('restate the key fact in your reply');
    expect(prompt).toMatch(/alongside a tool call/);
    expect(prompt).toMatch(/a reply without a tool call ends your turn/i);
  });
});
