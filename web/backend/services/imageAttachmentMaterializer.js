import { createHash } from 'crypto';
import { constants as fsConstants } from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { loadProjectManifest } from '../agent/scaffoldManifest.js';

const MAX_ASSETS_PER_TURN = 5;
const MAX_NORMALIZED_BYTES = 5 * 1024 * 1024;
const MAX_INPUT_PIXELS = 25_000_000;
const REFERENCE_ONLY_PATTERN = /\bas\s+(?:a\s+)?(?:visual\s+)?(?:reference|inspiration)(?:\s+only)?\b|\b(?:reference|inspiration)\s+only\b/i;
const ATTACHED_IMAGE_PATTERN = /\b(?:attached|uploaded|this)\s+(?:image|photo|picture|screenshot|logo|asset)\b|\b(?:image|photo|picture|screenshot|logo|asset)\s+(?:attachment|upload)\b/i;
const MATERIALIZE_VERB_PATTERN = /\b(?:use|add|include|install|place|put|set|replace|make|apply)\b/i;

function isContained(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function safeStem(name) {
  const ext = path.extname(String(name || ''));
  return path.basename(String(name || 'image'), ext)
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'image';
}

function safeSourceName(name) {
  return path.basename(String(name || 'image'))
    .replace(/[^a-zA-Z0-9._ -]+/g, '_')
    .slice(0, 128) || 'image';
}

async function ensureSafeDirectory(root, segments) {
  const realRoot = await fsp.realpath(root);
  let current = realRoot;
  for (const segment of segments) {
    const next = path.join(current, segment);
    try {
      const stat = await fsp.lstat(next);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error(`Unsafe project asset directory: ${path.relative(realRoot, next)}`);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      await fsp.mkdir(next, { mode: 0o755 });
    }
    const realNext = await fsp.realpath(next);
    if (!isContained(realRoot, realNext)) {
      throw new Error(`Project asset directory escapes runtime root: ${segment}`);
    }
    current = realNext;
  }
  return current;
}

async function writeExclusiveOrReuse(filePath, content) {
  try {
    const handle = await fsp.open(
      filePath,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
      0o644,
    );
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    return;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  let existingHandle;
  try {
    existingHandle = await fsp.open(filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const stat = await existingHandle.stat();
    if (!stat.isFile()) throw new Error(`Existing project asset is not a regular file: ${path.basename(filePath)}`);
    const existing = await existingHandle.readFile();
    if (!existing.equals(content)) {
      throw new Error(`Existing project asset does not match normalized attachment: ${path.basename(filePath)}`);
    }
  } finally {
    await existingHandle?.close();
  }
}

export function shouldMaterializeImageAttachments(prompt) {
  const text = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!text || REFERENCE_ONLY_PATTERN.test(text)) return false;
  return ATTACHED_IMAGE_PATTERN.test(text) && MATERIALIZE_VERB_PATTERN.test(text);
}

export function formatMaterializedImageAssets(assets) {
  if (!Array.isArray(assets) || assets.length === 0) return '';
  const lines = assets.map((asset) => (
    `- ${asset.sourceName}: project file \`${asset.projectPath}\`; browser URL \`${asset.browserPath}\``
  ));
  return `## User-provided project assets\nThe user explicitly asked to include these uploaded images. Normalized copies are already present in the project. Use the exact paths below; do not invent or download replacement filenames.\n${lines.join('\n')}`;
}

export async function materializeImageAttachments({ projectDir, attachments }) {
  const images = Array.isArray(attachments)
    ? attachments.filter((attachment) => attachment?.type === 'image' && attachment?.base64)
    : [];
  if (images.length === 0) return [];
  if (images.length > MAX_ASSETS_PER_TURN) {
    throw new Error(`Too many image assets (max ${MAX_ASSETS_PER_TURN})`);
  }

  const projectRoot = await fsp.realpath(projectDir);
  const manifest = await loadProjectManifest(projectRoot);
  const previewCwd = manifest?.previewCwd || '.';
  const runtimeCandidate = path.resolve(projectRoot, previewCwd);
  if (!isContained(projectRoot, runtimeCandidate)) {
    throw new Error(`Project preview directory escapes project root: ${previewCwd}`);
  }
  const runtimeRoot = await fsp.realpath(runtimeCandidate);
  if (!isContained(projectRoot, runtimeRoot)) {
    throw new Error(`Project preview directory resolves outside project root: ${previewCwd}`);
  }

  const vanilla = manifest?.framework === 'vanilla-html-js';
  const assetSegments = vanilla ? ['assets', 'codebase-uploads'] : ['public', 'codebase-uploads'];
  const assetDir = await ensureSafeDirectory(runtimeRoot, assetSegments);
  const sharp = (await import('sharp')).default;
  const results = [];

  for (const attachment of images) {
    let input;
    try {
      input = Buffer.from(attachment.base64, 'base64');
    } catch {
      throw new Error(`Invalid base64 image attachment: ${attachment.name || 'image'}`);
    }
    if (input.length === 0 || input.length > MAX_NORMALIZED_BYTES) {
      throw new Error(`Invalid normalized image size for ${attachment.name || 'image'}`);
    }

    let normalized;
    try {
      normalized = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .webp({ quality: 90 })
        .toBuffer();
    } catch {
      throw new Error(`Uploaded image could not be decoded: ${attachment.name || 'image'}`);
    }
    if (normalized.length === 0 || normalized.length > MAX_NORMALIZED_BYTES) {
      throw new Error(`Normalized image is too large: ${attachment.name || 'image'}`);
    }

    const digest = createHash('sha256').update(normalized).digest('hex').slice(0, 12);
    const fileName = `${safeStem(attachment.name)}-${digest}.webp`;
    const filePath = path.join(assetDir, fileName);
    await writeExclusiveOrReuse(filePath, normalized);

    const projectPath = path.relative(projectRoot, filePath).split(path.sep).join('/');
    const browserPath = vanilla
      ? `./${assetSegments.join('/')}/${fileName}`
      : `/codebase-uploads/${fileName}`;
    results.push({
      sourceName: safeSourceName(attachment.name),
      projectPath,
      browserPath,
      bytes: normalized.length,
      sha256: createHash('sha256').update(normalized).digest('hex'),
    });
  }

  return results;
}
