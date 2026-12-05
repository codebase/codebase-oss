import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { composeSystemPrompt } from '../agent/prompts/system.js';
import { DESIGN_PREFLIGHT } from '../agent/prompts/designPreflight.js';
import { buildSystemPrompt } from '../agent/systemPrompt.js';

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'img-policy-')));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('image prompt policy', () => {
  it('has the model generate the hero and at most one more image on a first build', () => {
    const out = composeSystemPrompt();
    expect(out).toContain('call `generate_image` for the **hero image** and **at most one more** key image');
    expect(out).toContain('src="/images/placeholder.svg"');
    expect(out).toContain('never `next/image` `<Image>`');
    expect(out).toContain('use placeholder markup for that slot and keep building');
    expect(out).not.toContain('Leave `src` off');
    expect(out).not.toContain('ALWAYS USE THIS');
  });

  it('keeps every scaffold orientation consistent with the image policy', async () => {
    for (const scaffoldId of ['scaffold-vanilla', 'scaffold-react', 'scaffold-next', 'scaffold-base']) {
      const prompt = await buildSystemPrompt({ projectRoot: root, scaffoldId, backendToolsAvailable: false });
      expect(prompt).not.toContain('The preview renders these as clickable "Generate" cards');
      expect(prompt).not.toContain('no placeholder cards');
      expect(prompt).toMatch(/at most (one more|two images)/);
    }
    const next = await buildSystemPrompt({ projectRoot: root, scaffoldId: 'scaffold-next', backendToolsAvailable: false });
    expect(next).toContain('Use a plain `<img>`, never `next/image` `<Image>`');
    expect(next).not.toContain('(or Next `<Image>`)');
  });

  it('design pre-flight flags src-less images instead of demanding real photos', () => {
    expect(DESIGN_PREFLIGHT).toContain('An `<img>` with no `src`');
    expect(DESIGN_PREFLIGHT).not.toContain('instead of a real or generated image');
  });
});
