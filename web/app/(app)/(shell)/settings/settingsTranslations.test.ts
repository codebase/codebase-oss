import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';

/**
 * Guards against the failure mode where a settings panel calls
 * `t('some.key')` for a key no locale bundle defines. next-intl renders the
 * raw key path in that case, so the UI ships strings like
 * `settings.billing.usageDashboard.summary.totalTokens` straight to users —
 * visible on the page, invisible to typecheck and to every render test that
 * does not assert on copy.
 */

// settings -> (shell) -> (app) -> app -> web
const WEB_DIR = path.resolve(__dirname, '..', '..', '..', '..');
const SETTINGS_DIR = __dirname;
const MESSAGES_DIR = path.join(WEB_DIR, 'i18n', 'messages');

function collectSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectSources(full, out);
      continue;
    }
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
    out.push(full);
  }
  return out;
}

function resolve(bundle: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      bundle,
    );
}

/**
 * Maps each `const x = useTranslations('ns')` binding to its namespace(s).
 * A file may bind the same identifier to different namespaces in separate
 * component scopes, so a key counts as resolved if it lands under any of
 * them — this test is a floor on coverage, not a scope-accurate resolver.
 */
function namespacesByBinding(source: string): Map<string, string[]> {
  const bindings = new Map<string, string[]>();
  const re = /const\s+(\w+)\s*=\s*useTranslations\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
  for (const match of source.matchAll(re)) {
    const [, binding, namespace] = match;
    const existing = bindings.get(binding!) ?? [];
    existing.push(namespace!);
    bindings.set(binding!, existing);
  }
  return bindings;
}

/**
 * Static `t('literal.key')` calls only. Template literals carrying a `${}`
 * interpolation are skipped — their key is not knowable without running the
 * component.
 */
function staticKeys(source: string, binding: string): string[] {
  const re = new RegExp(`\\b${binding}\\(\\s*(['"\`])([^'"\`$]+)\\1`, 'g');
  return [...source.matchAll(re)].map((match) => match[2]!);
}

function missingKeysFor(bundle: unknown): string[] {
  const missing: string[] = [];

  for (const file of collectSources(SETTINGS_DIR)) {
    const source = readFileSync(file, 'utf8');
    const bindings = namespacesByBinding(source);
    if (bindings.size === 0) continue;

    for (const [binding, namespaces] of bindings) {
      for (const key of staticKeys(source, binding)) {
        const resolvesSomewhere = namespaces.some(
          (namespace) => typeof resolve(bundle, `${namespace}.${key}`) === 'string',
        );
        if (!resolvesSomewhere) {
          missing.push(`${path.relative(WEB_DIR, file)} → ${namespaces[0]}.${key}`);
        }
      }
    }
  }

  return [...new Set(missing)].sort();
}

describe('settings translation coverage', () => {
  it('resolves every static translation key used by the settings surface in English', () => {
    const en = JSON.parse(readFileSync(path.join(MESSAGES_DIR, 'en.json'), 'utf8'));
    expect(missingKeysFor(en)).toEqual([]);
  });

  it('resolves those same keys in every shipped locale bundle', () => {
    const locales = readdirSync(MESSAGES_DIR).filter((file) => file.endsWith('.json'));
    expect(locales.length).toBeGreaterThan(1);

    const gaps: string[] = [];
    for (const file of locales) {
      const bundle = JSON.parse(readFileSync(path.join(MESSAGES_DIR, file), 'utf8'));
      for (const key of missingKeysFor(bundle)) {
        gaps.push(`${file}: ${key}`);
      }
    }

    expect(gaps).toEqual([]);
  });

  /**
   * Resolving a key is not the same as being able to render it. A stray ICU
   * brace throws at render, and a translator who renames `{count}` to a local
   * word makes the placeholder ship as literal text. Both compile fine and
   * pass the coverage checks above.
   */
  it('compiles every settings message in every locale with the English placeholder set', () => {
    const localeFiles = readdirSync(MESSAGES_DIR).filter((file) => file.endsWith('.json'));
    const en = JSON.parse(readFileSync(path.join(MESSAGES_DIR, 'en.json'), 'utf8'));

    const flatten = (node: unknown, prefix = ''): Array<[string, string]> => {
      if (typeof node === 'string') return [[prefix, node]];
      if (!node || typeof node !== 'object') return [];
      return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
        flatten(value, prefix ? `${prefix}.${key}` : key),
      );
    };

    /**
     * Argument names off the parsed ICU AST, not a brace regex — a regex also
     * catches the literal text inside plural branches (`=1 {1 conversion}`),
     * which flags every single-plural-form locale as broken.
     */
    const argumentNames = (ast: unknown, into = new Set<string>()): Set<string> => {
      for (const node of Array.isArray(ast) ? ast : []) {
        const element = node as { type?: number; value?: unknown; options?: Record<string, { value: unknown }> };
        // Types 1-6 are argument/number/date/time/select/plural; all name an arg.
        if (typeof element.type === 'number' && element.type >= 1 && element.type <= 6) {
          if (typeof element.value === 'string') into.add(element.value);
        }
        for (const option of Object.values(element.options ?? {})) {
          argumentNames(option.value, into);
        }
      }
      return into;
    };

    const settingsKeys = flatten(resolve(en, 'settings'), 'settings');
    expect(settingsKeys.length).toBeGreaterThan(50);

    const problems: string[] = [];

    for (const file of localeFiles) {
      const bundle = JSON.parse(readFileSync(path.join(MESSAGES_DIR, file), 'utf8'));

      for (const [key, englishMessage] of settingsKeys) {
        const translated = resolve(bundle, key);
        if (typeof translated !== 'string') continue;

        let actual: Set<string>;
        let expected: Set<string>;
        try {
          actual = argumentNames(parse(translated));
          expected = argumentNames(parse(englishMessage));
        } catch (error) {
          problems.push(`${file}: ${key} does not compile — ${(error as Error).message}`);
          continue;
        }

        const dropped = [...expected].filter((name) => !actual.has(name));
        if (dropped.length > 0) {
          problems.push(`${file}: ${key} is missing placeholder(s) ${dropped.join(', ')}`);
        }
      }
    }

    expect(problems).toEqual([]);
  });

  it('finds translation bindings to check — the scanner must not silently pass on zero files', () => {
    const scanned = collectSources(SETTINGS_DIR).filter(
      (file) => namespacesByBinding(readFileSync(file, 'utf8')).size > 0,
    );
    expect(scanned.length).toBeGreaterThan(5);
  });
});
