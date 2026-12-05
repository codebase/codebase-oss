/**
 * Image prompts describe the physical subject, never the website the image
 * sits on. Evidence: prod 2026-09-28, project 21acf1f3 ("A booking site for a
 * neighborhood bike repair shop, with services and prices, photos of the
 * workshop, and a form to book a repair") got three "workshop" photos that
 * were websites on tablets and laptops, because the app description was
 * appended to every inferred prompt.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore — JS module
import { finalizeImagePrompt, sanitizeImagePrompt, subjectFromAppDescription } from '../lib/imagePrompt.js';

const BIKE_SHOP = 'A booking site for a neighborhood bike repair shop, with services and prices, photos of the workshop, and a form to book a repair';
const UI_WORDS = /\b(site|website|web\s?page|landing|app|dashboard|ui|interface|screen|screenshot|mock-?up|booking|form|laptop|tablet)\b/i;

describe('subjectFromAppDescription', () => {
  it('keeps the business and drops the software around it', () => {
    expect(subjectFromAppDescription(BIKE_SHOP)).toBe('a neighborhood bike repair shop');
  });

  it('handles other common app phrasings', () => {
    expect(subjectFromAppDescription('Build me a landing page for my pottery studio with a newsletter signup')).toBe('my pottery studio');
    expect(subjectFromAppDescription('Bike repair shop website with online booking')).toBe('Bike repair shop');
    expect(subjectFromAppDescription('A dashboard to track my running mileage')).toBe('');
    expect(subjectFromAppDescription('')).toBe('');
  });
});

describe('sanitizeImagePrompt', () => {
  it('rewrites a model prompt that asks for the website', () => {
    const out = sanitizeImagePrompt('Hero image for a bike repair website, workshop front, warm light');
    expect(out).not.toMatch(UI_WORDS);
    expect(out).toContain('bike repair');
    expect(out).toContain('workshop front');
  });

  it('drops screens and mockups the old guidance taught', () => {
    const out = sanitizeImagePrompt('Modern SaaS dashboard on a laptop screen, soft purple gradient background, minimal UI, professional product mockup');
    expect(out).not.toMatch(UI_WORDS);
  });

  it('leaves a physical-subject prompt alone', () => {
    const prompt = 'Sunlit bicycle repair workshop, tools on a pegboard, wooden workbench, photorealistic';
    expect(sanitizeImagePrompt(prompt)).toBe(prompt);
  });

  it('keeps physical sites and pages', () => {
    expect(sanitizeImagePrompt('Busy construction site at dusk')).toBe('Busy construction site at dusk');
    expect(sanitizeImagePrompt('Open book, close-up of a yellowed page')).toBe('Open book, close-up of a yellowed page');
  });

  it('does not eat words that merely contain a UI word', () => {
    expect(sanitizeImagePrompt('Apple orchard at dawn, platform of the old train station')).toBe('Apple orchard at dawn, platform of the old train station');
  });
});

describe('finalizeImagePrompt', () => {
  it('appends a photograph guard with no screens, UI, website or text', () => {
    const out = finalizeImagePrompt('Workshop front of a neighborhood bike repair shop');
    expect(out).toMatch(/^Workshop front of a neighborhood bike repair shop\./);
    expect(out).toMatch(/photograph/i);
    expect(out).toMatch(/no screens/i);
    expect(out).toMatch(/no user interface/i);
    expect(out).toMatch(/no website/i);
    expect(out).toMatch(/no text/i);
  });

  it('keeps an illustration an illustration', () => {
    const out = finalizeImagePrompt('Flat vector illustration of a bicycle wheel');
    expect(out).not.toMatch(/photograph/i);
    expect(out).toMatch(/no user interface/i);
  });

  it('is idempotent', () => {
    const once = finalizeImagePrompt('Sunlit bicycle workshop');
    expect(finalizeImagePrompt(once)).toBe(once);
  });

  it('stays within the generator prompt limit', () => {
    expect(finalizeImagePrompt('bicycle '.repeat(200)).length).toBeLessThanOrEqual(600);
  });
});
