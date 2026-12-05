/**
 * The source pack digests scaffold files instead of pasting them. The
 * vanilla pack alone was ~35 KB of a ~70 KB system prompt, and the model's
 * pre-first-write planning burst (~95 s) tracked that size; it can
 * `read_file` anything it actually edits. Only files that are the few-shot
 * example (a game scaffold's reference game, vanilla's main.js) stay inline.
 */
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildScaffoldSourcePack,
  digestFile,
  // @ts-ignore — plain JS module
} from '../agent/scaffoldSourcePack.js';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scaffolding');

describe('digestFile', () => {
  it('lists JS exports with their signature and the first JSDoc sentence', () => {
    const src = [
      '// @ts-check',
      '/**',
      ' * Query one element. Returns null when nothing matches.',
      ' * @param {string} selector',
      ' */',
      'export const $ = (selector, root = document) => root.querySelector(selector);',
      '',
      '/** Delegated listener; returns a disposer. */',
      'export function on(target, type, selectorOrHandler, maybeHandler) {',
      '  return () => {};',
      '}',
      'export class Store { constructor(initial) {} }',
      'export default function render() {}',
      'const internal = 1;',
      'export { internal as exposed };',
    ].join('\n');
    const out = digestFile('src/dom.js', src)!;
    expect(out).toContain('<digest path="src/dom.js" lines="15">');
    expect(out).toContain('$(selector, root = document) — Query one element.');
    expect(out).toContain('on(target, type, selectorOrHandler, maybeHandler) — Delegated listener; returns a disposer.');
    expect(out).toContain('class Store');
    expect(out).toContain('default render()');
    expect(out).toContain('exposed');
    expect(out).not.toContain('querySelector'); // bodies never leak into the digest
  });

  it('lists CSS custom properties and class names', () => {
    const css = ':root { --color-bg: #fff; --space-2: 8px; }\n.btn { color: red; }\n.btn--ghost:hover { }\n.card .title { }\n@media (max-width: 700px) { .btn { } }\n'
      + '/* padding so the file is past the whole-file threshold */\n'.repeat(8);
    const out = digestFile('styles/tokens.css', css)!;
    expect(out).toContain('tokens: --color-bg, --space-2');
    expect(out).toContain('classes: .btn, .btn--ghost, .card, .title');
    expect(out).not.toContain('#fff');
  });

  it('lists HTML ids, scripts and stylesheets', () => {
    const html = '<!doctype html><html><head><link rel="stylesheet" href="styles/app.css"><script type="module" src="src/main.js"></script></head><body><header id="app-header"></header><main id="app"></main>'
      + '<!-- padding so the file is past the whole-file threshold -->'.repeat(8) + '</body></html>';
    const out = digestFile('index.html', html)!;
    expect(out).toContain('ids: #app-header, #app');
    expect(out).toContain('scripts: src/main.js');
    expect(out).toContain('stylesheets: styles/app.css');
  });

  it('keeps package.json and tiny files whole', () => {
    expect(digestFile('package.json', '{"name":"x"}')).toBeNull();
    expect(digestFile('src/tiny.js', 'export const a = 1;\n')).toBeNull();
  });
});

describe('vanilla source pack', () => {
  it('is a digest: small, lists the primitives, keeps only main.js whole', async () => {
    const pack = await buildScaffoldSourcePack(path.join(SCAFFOLDS, 'scaffold-vanilla'), 'scaffold-vanilla');
    expect(pack).toBeTruthy();
    expect(Buffer.byteLength(pack, 'utf-8')).toBeLessThan(9_000);
    expect(pack).toContain('## Scaffold Digest: scaffold-vanilla');
    expect(pack).toContain('<file path="src/main.js">');
    expect(pack).toContain('<file path="package.json">');
    for (const f of ['src/router.js', 'src/store.js', 'src/dom.js', 'src/storage.js', 'styles/tokens.css', 'styles/components.css', 'index.html']) {
      expect(pack, f).toContain(`<digest path="${f}"`);
      expect(pack, f).not.toContain(`<file path="${f}">`);
    }
    expect(pack).toMatch(/el\(tag, props = null, children = null\)/);
    expect(pack).toContain('read_file');
  });

  it('still inlines the reference game for game scaffolds', async () => {
    const pack = await buildScaffoldSourcePack(path.join(SCAFFOLDS, 'scaffold-game'), 'scaffold-game');
    expect(pack).toContain('<file path="src/game.js">');
  });
});
