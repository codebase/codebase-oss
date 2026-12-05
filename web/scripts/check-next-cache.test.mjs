#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scanNextCache } from './check-next-cache.mjs';

function makeTempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codebase-next-cache-'));
}

function writeFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

test('passes when no Next server cache exists yet', () => {
  const root = makeTempProject();
  const result = scanNextCache(root);

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.missingCount, 0);
});

test('passes when referenced vendor chunks exist', () => {
  const root = makeTempProject();
  writeFile(
    path.join(root, '.next/server/app/page.js'),
    'var page = __webpack_require__.X(0, ["vendor-chunks/@rainbow-me","vendor-chunks/next"], () => ({}));',
  );
  writeFile(path.join(root, '.next/server/vendor-chunks/@rainbow-me.js'), 'module.exports = {};');
  writeFile(path.join(root, '.next/server/vendor-chunks/next.js'), 'module.exports = {};');

  const result = scanNextCache(root);

  assert.equal(result.ok, true);
  assert.equal(result.skipped, false);
  assert.equal(result.referencedChunks, 2);
  assert.equal(result.missingCount, 0);
});

test('fails when a compiled route references a missing vendor chunk', () => {
  const root = makeTempProject();
  writeFile(
    path.join(root, '.next/server/app/(app)/workspace/[id]/page.js'),
    'var page = __webpack_require__.X(0, ["vendor-chunks/@rainbow-me","vendor-chunks/next"], () => ({}));',
  );
  writeFile(path.join(root, '.next/server/vendor-chunks/next.js'), 'module.exports = {};');

  const result = scanNextCache(root);

  assert.equal(result.ok, false);
  assert.equal(result.missingCount, 1);
  assert.deepEqual(result.missing, [
    {
      file: '.next/server/app/(app)/workspace/[id]/page.js',
      chunk: '.next/server/vendor-chunks/@rainbow-me.js',
      reference: 'vendor-chunks/@rainbow-me',
    },
  ]);
});

test('deduplicates repeated missing references in one file', () => {
  const root = makeTempProject();
  writeFile(
    path.join(root, '.next/server/app/page.js'),
    '["vendor-chunks/@rainbow-me","vendor-chunks/@rainbow-me"];',
  );

  const result = scanNextCache(root);

  assert.equal(result.ok, false);
  assert.equal(result.missingCount, 1);
});

test('handles vendor chunk refs inside webpack eval escaped strings', () => {
  const root = makeTempProject();
  writeFile(
    path.join(root, '.next/server/instrumentation.js'),
    'eval("__webpack_require__.e(\\"vendor-chunks/@sentry\\")");',
  );
  writeFile(path.join(root, '.next/server/vendor-chunks/@sentry.js'), 'module.exports = {};');

  const result = scanNextCache(root);

  assert.equal(result.ok, true);
  assert.equal(result.referencedChunks, 1);
  assert.equal(result.missingCount, 0);
});
