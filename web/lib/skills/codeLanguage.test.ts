import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { resolveLanguage } from './codeLanguage';
import { loadSkills } from './loader';

// The grammar names prism-async-light can actually load, read from the package
// itself rather than hardcoded — if a dependency bump drops a language, this
// test fails instead of the UI quietly losing highlighting.
function loadableGrammars(): Set<string> {
  const require = createRequire(import.meta.url);
  const src = require('node:fs').readFileSync(
    require.resolve('react-syntax-highlighter/dist/cjs/async-languages/prism.js'),
    'utf8',
  ) as string;
  return new Set([...src.matchAll(/^\s+([a-zA-Z0-9_]+):/gm)].map(m => m[1]!));
}

function fenceTagsInCatalog(): string[] {
  const tags = new Set<string>();
  for (const skill of loadSkills()) {
    for (const match of skill.body.matchAll(/^```([a-zA-Z0-9_+-]+)\s*$/gm)) {
      tags.add(match[1]!.toLowerCase());
    }
  }
  return [...tags];
}

describe('resolveLanguage', () => {
  it('canonicalises aliases the async loader has no entry for', () => {
    expect(resolveLanguage('ts')).toBe('typescript');
    expect(resolveLanguage('js')).toBe('javascript');
    expect(resolveLanguage('html')).toBe('markup');
    expect(resolveLanguage('env')).toBe('bash');
    expect(resolveLanguage('yml')).toBe('yaml');
  });

  it('is case-insensitive', () => {
    expect(resolveLanguage('TS')).toBe('typescript');
  });

  it('passes canonical names straight through', () => {
    expect(resolveLanguage('typescript')).toBe('typescript');
    expect(resolveLanguage('json')).toBe('json');
  });

  it('returns null for plain text and for an absent tag', () => {
    expect(resolveLanguage('text')).toBeNull();
    expect(resolveLanguage('plaintext')).toBeNull();
    expect(resolveLanguage(null)).toBeNull();
    expect(resolveLanguage('')).toBeNull();
  });

  it('resolves every fence tag in the catalog to a loadable grammar', () => {
    const grammars = loadableGrammars();
    expect(grammars.size).toBeGreaterThan(100);

    const tags = fenceTagsInCatalog();
    expect(tags.length).toBeGreaterThan(0);

    const unhighlightable = tags.filter(tag => {
      const resolved = resolveLanguage(tag);
      return resolved !== null && !grammars.has(resolved);
    });
    expect(unhighlightable).toEqual([]);
  });

  it('covers the markdown grammar the raw SKILL.md view renders with', () => {
    expect(loadableGrammars().has(resolveLanguage('markdown')!)).toBe(true);
  });
});
