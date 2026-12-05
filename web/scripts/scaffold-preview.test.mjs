#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  contentType,
  resolveStaticPath,
  resolveScaffoldFile,
  readScaffoldMeta,
  discoverScaffolds,
  discoverProjects,
  renderGallery,
} from './scaffold-preview.mjs';
import { presetScaffoldIds } from '../backend/services/scaffoldPresets.js';

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codebase-preview-'));
}
function write(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}
function makeScaffold(root, id, manifest, context = '') {
  const dir = path.join(root, id);
  write(path.join(dir, '.codebase', 'scaffold-manifest.json'), JSON.stringify({ scaffoldId: id, ...manifest }));
  write(path.join(dir, 'index.html'), '<!doctype html><title>ok</title>');
  if (context) write(path.join(dir, 'CONTEXT.md'), context);
  return dir;
}

test('contentType maps known extensions and defaults safely', () => {
  assert.equal(contentType('a/b.js'), 'text/javascript; charset=utf-8');
  assert.equal(contentType('x.wasm'), 'application/wasm');
  assert.equal(contentType('x.HTML'), 'text/html; charset=utf-8'); // case-insensitive
  assert.equal(contentType('x.unknownext'), 'application/octet-stream');
});

test('resolveStaticPath serves files inside root and directory index', () => {
  const root = tmp();
  write(path.join(root, 'index.html'), 'home');
  write(path.join(root, 'src', 'main.js'), 'code');
  assert.equal(resolveStaticPath(root, '/'), path.join(root, 'index.html'));
  assert.equal(resolveStaticPath(root, '/src/main.js'), path.join(root, 'src', 'main.js'));
  assert.equal(resolveStaticPath(root, '/src/'), null); // no index.html in src → not found
});

test('resolveStaticPath rejects path traversal (the security boundary)', () => {
  const root = tmp();
  write(path.join(root, 'index.html'), 'home');
  write(path.join(path.dirname(root), 'secret.txt'), 'SECRET');
  assert.equal(resolveStaticPath(root, '/../secret.txt'), null);
  assert.equal(resolveStaticPath(root, '/..%2fsecret.txt'), null); // encoded
  assert.equal(resolveStaticPath(root, '/nope.js'), null); // missing file
});

test('readScaffoldMeta reads manifest + description; ignores non-scaffolds', () => {
  const root = tmp();
  const dir = makeScaffold(root, 'scaffold-x', { framework: 'threejs-vanilla', previewMode: 'static' },
    '# Project Context\n## What we\'re building\nA browser 3D mini-game.\n');
  const meta = readScaffoldMeta(dir);
  assert.equal(meta.id, 'scaffold-x');
  assert.equal(meta.framework, 'threejs-vanilla');
  assert.equal(meta.previewMode, 'static');
  assert.match(meta.description, /3D mini-game/);
  // A directory without a manifest is not a scaffold.
  fs.mkdirSync(path.join(root, 'not-a-scaffold'));
  assert.equal(readScaffoldMeta(path.join(root, 'not-a-scaffold')), null);
});

test('discoverScaffolds finds and sorts scaffold-* dirs only', () => {
  const root = tmp();
  makeScaffold(root, 'scaffold-b', { framework: 'vanilla-html-js' });
  makeScaffold(root, 'scaffold-a', { framework: 'threejs-vanilla' });
  fs.mkdirSync(path.join(root, 'ignore-me'));
  const found = discoverScaffolds(root);
  assert.deepEqual(found.map((s) => s.id), ['scaffold-a', 'scaffold-b']);
});

test('a preset base is listed once per preset and served overlay-first', () => {
  const root = tmp();
  // scaffold-3d is the real preset base; build a miniature of it.
  const base = path.join(root, 'scaffold-3d');
  write(path.join(base, '.codebase', 'scaffold-manifest.json'), JSON.stringify({
    scaffoldId: 'scaffold-3d', presets: ['arena', 'runner'], framework: 'threejs-vanilla', previewMode: 'static',
  }));
  write(path.join(base, 'src', 'engine.js'), 'shared engine');
  write(path.join(base, 'presets', 'arena', 'index.html'), 'arena shell');
  write(path.join(base, 'presets', 'arena', 'src', 'main.js'), 'arena game');
  write(path.join(base, 'presets', 'runner', 'index.html'), 'runner shell');
  write(path.join(base, 'presets', 'runner', 'src', 'main.js'), 'runner game');
  makeScaffold(root, 'scaffold-vanilla', { framework: 'vanilla-html-js' });

  const found = discoverScaffolds(root);
  const expected = [...presetScaffoldIds('scaffold-3d').filter((id) => /arena|runner/.test(id)), 'scaffold-vanilla'].sort();
  assert.deepEqual(found.map((s) => s.id), expected, 'the base itself is not listed; its presets are');

  const arena = found.find((s) => s.id === 'scaffold-3d-arena');
  assert.equal(arena.overlayDir, path.join(base, 'presets', 'arena'));
  assert.equal(resolveScaffoldFile(arena, '/'), path.join(base, 'presets', 'arena', 'index.html'));
  assert.equal(resolveScaffoldFile(arena, '/src/main.js'), path.join(base, 'presets', 'arena', 'src', 'main.js'));
  assert.equal(resolveScaffoldFile(arena, '/src/engine.js'), path.join(base, 'src', 'engine.js'));
  assert.equal(resolveScaffoldFile(arena, '/../secret.txt'), null);
  // A preset whose overlay is missing is not offered.
  assert.equal(readScaffoldMeta(base, 'scaffold-3d-fps'), null);
});

test('discoverProjects lists only folders with an index.html', () => {
  const root = tmp();
  write(path.join(root, 'game1', 'index.html'), 'g1');
  fs.mkdirSync(path.join(root, 'no-entry'));
  assert.deepEqual(discoverProjects(root).map((p) => p.id), ['game1']);
  assert.deepEqual(discoverProjects(path.join(root, 'does-not-exist')), []);
});

test('renderGallery escapes ids and marks proxy scaffolds as needing a build', () => {
  const html = renderGallery({
    scaffolds: [
      { id: 'scaffold-3d-arena', framework: 'threejs-vanilla', previewMode: 'static', description: 'A <game>' },
      { id: 'scaffold-next', framework: 'nextjs-app-router', previewMode: 'proxy', description: '' },
    ],
    projects: [],
  });
  assert.match(html, /scaffold-3d-arena/);
  assert.match(html, /&lt;game&gt;/); // description HTML-escaped
  assert.match(html, /needs the full app/); // proxy → no live iframe
  assert.match(html, /preview\/scaffold\/scaffold-3d-arena/);
});
