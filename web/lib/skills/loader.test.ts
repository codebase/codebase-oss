import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getSkillBySlug, loadSkills } from './loader';

describe('skill loader', () => {
  it('loads at least one skill from web/skills', () => {
    expect(loadSkills().length).toBeGreaterThan(0);
  });

  it('slugs a skill by its directory, not its frontmatter name', () => {
    // The detail route resolves on slug. If slug ever fell back to `name`,
    // a skill whose frontmatter name differs from its folder would 404.
    for (const skill of loadSkills()) {
      expect(existsSync(join(process.cwd(), 'skills', skill.slug, 'SKILL.md'))).toBe(true);
    }
  });

  it('keeps slugs unique so a detail URL resolves to one skill', () => {
    const slugs = loadSkills().map(s => s.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('emits URL-safe slugs', () => {
    for (const skill of loadSkills()) {
      expect(skill.slug).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    }
  });

  it('resolves a skill by slug and returns undefined for an unknown one', () => {
    const first = loadSkills()[0]!;
    expect(getSkillBySlug(first.slug)?.slug).toBe(first.slug);
    expect(getSkillBySlug('no-such-skill')).toBeUndefined();
  });

  it('keeps raw as the verbatim file and body as the frontmatter-stripped remainder', () => {
    for (const skill of loadSkills()) {
      // The raw view exists to show what you would copy into a skills dir,
      // so it must still carry the frontmatter the body deliberately drops.
      expect(skill.raw.startsWith('---\n')).toBe(true);
      expect(skill.raw).toContain(`description: ${skill.description.slice(0, 40)}`);
      expect(skill.body.startsWith('---\n')).toBe(false);
      expect(skill.raw).toContain(skill.body.slice(0, 80));
    }
  });
});
