import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import sitemap from './sitemap';
import { TEMPLATES } from './(app)/(shell)/templates/templateData';
import { loadSkills } from '@/lib/skills/loader';

describe('sitemap', () => {
  const originalEnv = process.env.NEXT_PUBLIC_BASE_URL;
  const originalChatEnabled = process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = originalEnv;
    process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED = originalChatEnabled;
  });

  it('includes the home page at priority 1.0', async () => {
    const entries = await sitemap();
    const home = entries.find((e) => e.url === 'https://codebase.design');
    expect(home).toBeDefined();
    expect(home?.priority).toBe(1.0);
  });

  it('enumerates every key marketing route', async () => {
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls).toContain('https://codebase.design/ai-website-builder');
    expect(urls).toContain('https://codebase.design/ai-app-builder');
    expect(urls).toContain('https://codebase.design/changelog');
    expect(urls).toContain('https://codebase.design/waitlist');
    expect(urls).toContain('https://codebase.design/pricing');
    expect(urls).toContain('https://codebase.design/gallery');
    expect(urls).toContain('https://codebase.design/templates');
    expect(urls).toContain('https://codebase.design/frameworks');
    expect(urls).toContain('https://codebase.design/skills');
    expect(urls).toContain('https://codebase.design/agents');
    expect(urls).toContain('https://codebase.design/proof');
    expect(urls).toContain('https://codebase.design/models');
    expect(urls).toContain('https://codebase.design/downloads');
    expect(urls).toContain('https://codebase.design/referrals');
    expect(urls).toContain('https://codebase.design/security');
    expect(urls).toContain('https://codebase.design/terms');
    expect(urls).toContain('https://codebase.design/privacy');
    expect(urls).toContain('https://codebase.design/dpa');
  });

  it('never enumerates the removed chat page, whatever the old flag says', async () => {
    process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED = 'true';
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).not.toContain('https://codebase.design/chat');
  });

  it('enumerates every static template detail route', async () => {
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    for (const template of TEMPLATES) {
      expect(urls).toContain(`https://codebase.design/templates/${template.slug}`);
    }
  });

  it('enumerates every skill detail route', async () => {
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    const skills = loadSkills();
    expect(skills.length).toBeGreaterThan(0);
    for (const skill of skills) {
      expect(urls).toContain(`https://codebase.design/skills/${skill.slug}`);
    }
  });

  it('every entry has a lastModified Date', async () => {
    const entries = await sitemap();
    for (const e of entries) {
      expect(e.lastModified).toBeInstanceOf(Date);
    }
  });

  it('assigns monotonically reasonable priorities', async () => {
    const entries = await sitemap();
    for (const e of entries) {
      expect(e.priority).toBeGreaterThanOrEqual(0);
      expect(e.priority).toBeLessThanOrEqual(1);
    }
  });

  it('does not emit trailing slashes (home is the bare host)', async () => {
    const entries = await sitemap();
    for (const e of entries) {
      // Either the base host with no path, or a non-trailing-slash absolute URL.
      const isBase = e.url === 'https://codebase.design';
      const noTrailing = !e.url.endsWith('/');
      expect(isBase || noTrailing).toBe(true);
    }
  });
});
