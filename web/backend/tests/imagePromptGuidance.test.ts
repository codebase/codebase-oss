/**
 * The image guidance the model reads must teach physical-subject prompts.
 * It used to offer "modern SaaS dashboard on a laptop screen ... product
 * mockup" and "laptop on a clean white desk" as the example prompts, and
 * builds came back with websites where workshop photos belonged.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore — JS module
import { IMAGE_GEN } from '../agent/prompts/imageGen.js';
// @ts-ignore — JS module
import { TOOL_DEFINITIONS } from '../agent/toolDefinitions.js';
// @ts-expect-error JS module imported into TS test
import { BASE_SCAFFOLD } from '../services/scaffoldResolver.js';

const generateImage = (TOOL_DEFINITIONS as any[]).find((t) => t.function.name === 'generate_image').function;
const toolText = `${generateImage.description} ${generateImage.parameters.properties.prompt.description}`;
const SCREEN_EXAMPLES = /dashboard on a laptop|laptop screen|product mockup|laptop on a clean/i;

describe('image prompt guidance', () => {
  it('no longer shows screens or mockups as example prompts', () => {
    expect(IMAGE_GEN).not.toMatch(SCREEN_EXAMPLES);
    expect(toolText).not.toMatch(SCREEN_EXAMPLES);
  });

  it('tells the model to describe the physical subject, never the website', () => {
    for (const text of [IMAGE_GEN, toolText]) {
      expect(text).toMatch(/physical subject/i);
      expect(text).toMatch(/never the website/i);
    }
  });

  it('carries the rule into the Base imagery guidance', async () => {
    const { orientationOf } = await import('../services/scaffoldRegistry.js');
    const base = orientationOf(BASE_SCAFFOLD) as string;
    const imagery = base.split('\n').find((line) => line.includes('**Imagery (bake it in'));
    expect(imagery).toMatch(/never the website/i);
  });
});
