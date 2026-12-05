/**
 * Integration guards for the i18n surface.
 *
 * These tests catch the regression class that produced
 * `Failed to call useTranslations because the context from
 * NextIntlClientProvider was not found` at runtime — caused by:
 *   (a) a Server Component accidentally calling useTranslations, or
 *   (b) a locale JSON bundle missing from the production graph because
 *       request.ts loaded it through a dynamic-template `import()`.
 *
 * The checks below are static — no rendering — so they run in the
 * normal vitest pass and stay fast even as more components adopt
 * useTranslations.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from './config';

const REPO_ROOT = path.resolve(__dirname, '..');
const MESSAGES_DIR = path.resolve(__dirname, 'messages');
const SCAN_DIRS = [
  path.join(REPO_ROOT, 'app'),
  path.join(REPO_ROOT, 'components'),
  path.join(REPO_ROOT, 'hooks'),
];
const SKIP_SEGMENTS = new Set(['node_modules', '.next', '_generated']);

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_SEGMENTS.has(entry) || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...collectSourceFiles(full));
      continue;
    }
    if (full.endsWith('.test.ts') || full.endsWith('.test.tsx')) continue;
    if (/\.(ts|tsx)$/.test(full)) out.push(full);
  }
  return out;
}

const ALL_SOURCE_FILES = SCAN_DIRS.flatMap(collectSourceFiles);

describe('i18n integration guards', () => {
  it('every component that calls useTranslations has the use-client directive', () => {
    // Look for imports of client-only hooks specifically — match the
    // import statement, not stray mentions in comments or strings.
    const CLIENT_HOOK_IMPORT = /import\s*(?:type\s+)?\{[^}]*\b(?:useTranslations|useFormatter|useLocale|useNow|useTimeZone|useMessages)\b[^}]*\}\s*from\s*['"]next-intl['"]/;
    const offenders: string[] = [];
    for (const file of ALL_SOURCE_FILES) {
      const body = readFileSync(file, 'utf8');
      if (!CLIENT_HOOK_IMPORT.test(body)) continue;
      // First non-empty, non-comment line must be 'use client' (allow
      // surrounding quotes/semicolons and a leading BOM).
      const first = body
        .replace(/^﻿/, '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0 && !line.startsWith('//') && !line.startsWith('/*'));
      const isClient = first === `'use client';` || first === `"use client";`;
      if (!isClient) {
        offenders.push(path.relative(REPO_ROOT, file));
      }
    }
    expect(
      offenders,
      `Files use a client-only next-intl hook without a 'use client' directive: ${offenders.join(', ')}`,
    ).toEqual([]);
  });

  it('every supported locale has a JSON bundle on disk', () => {
    const present = new Set(
      readdirSync(MESSAGES_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, '')),
    );
    for (const locale of SUPPORTED_LOCALES) {
      expect(present.has(locale), `messages/${locale}.json missing`).toBe(true);
    }
  });

  it('every locale bundle is statically imported in request.ts', () => {
    // Static imports keep all JSON in the production graph. A dynamic
    // `import(\`./messages/${locale}.json\`)` previously caused locale
    // bundles to be omitted from the bundle, leaving the provider to
    // hydrate without messages.
    const requestSrc = readFileSync(path.join(__dirname, 'request.ts'), 'utf8');
    for (const locale of SUPPORTED_LOCALES) {
      const importPattern = new RegExp(
        `import\\s+\\w+\\s+from\\s+['"]\\./messages/${locale}\\.json['"]`,
      );
      expect(
        importPattern.test(requestSrc),
        `request.ts must statically import messages/${locale}.json`,
      ).toBe(true);
    }
    expect(
      /import\s*\(\s*[`'"]\.\/messages\/\$\{/.test(requestSrc),
      'request.ts must not use a dynamic-template import for messages — bundlers can drop those at build time',
    ).toBe(false);
  });

  it('every locale bundle parses as valid JSON', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const file = path.join(MESSAGES_DIR, `${locale}.json`);
      expect(() => JSON.parse(readFileSync(file, 'utf8'))).not.toThrow();
    }
  });

  it('keeps the audited pricing contract canonical across locale overlays', () => {
    const requestSrc = readFileSync(path.join(__dirname, 'request.ts'), 'utf8');
    expect(requestSrc).toMatch(/if \(pricing !== undefined\) return \{ \.\.\.merged, pricing \}/);
  });
});
