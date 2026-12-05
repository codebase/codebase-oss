#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VENDOR_CHUNK_RE = /["'`]vendor-chunks\/([^"'`\\]+?)(?:\\)?["'`]/g;

function toPosix(filePath) {
  return filePath.split(path.sep).join('/');
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }

  return files;
}

function relativeTo(root, filePath) {
  return toPosix(path.relative(root, filePath));
}

export function scanNextCache(root = process.cwd(), distDir = process.env.NEXT_DIST_DIR || '.next') {
  const projectRoot = path.resolve(root);
  const nextServer = path.join(projectRoot, distDir, 'server');

  if (!fs.existsSync(nextServer)) {
    return {
      ok: true,
      skipped: true,
      reason: `No ${distDir}/server cache found.`,
      checkedFiles: 0,
      referencedChunks: 0,
      missingCount: 0,
      missing: [],
    };
  }

  const files = walk(nextServer).filter((file) => file.endsWith('.js'));
  const referencedChunks = new Set();
  const missingByKey = new Map();

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(VENDOR_CHUNK_RE)) {
      const chunkRef = `vendor-chunks/${match[1]}`;
      const chunkPath = path.join(nextServer, `${chunkRef}.js`);
      referencedChunks.add(chunkRef);

      if (!fs.existsSync(chunkPath)) {
        const key = `${file}\0${chunkPath}`;
        if (!missingByKey.has(key)) {
          missingByKey.set(key, {
            file: relativeTo(projectRoot, file),
            chunk: relativeTo(projectRoot, chunkPath),
            reference: chunkRef,
          });
        }
      }
    }
  }

  const missing = [...missingByKey.values()];

  return {
    ok: missing.length === 0,
    skipped: false,
    checkedFiles: files.length,
    referencedChunks: referencedChunks.size,
    missingCount: missing.length,
    missing,
  };
}

function printResult(result) {
  const sample = result.missing.length > 20
    ? { ...result, missing: result.missing.slice(0, 20), truncated: result.missing.length - 20 }
    : result;

  const output = JSON.stringify(sample, null, 2);
  if (result.ok) {
    console.log(output);
  } else {
    console.error(output);
  }
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isCli) {
  const result = scanNextCache(process.argv[2] || process.cwd(), process.argv[3] || undefined);
  printResult(result);
  process.exit(result.ok ? 0 : 1);
}
