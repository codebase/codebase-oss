/**
 * Post-build image guarantee: every local image a build references exists
 * and is spelled so it resolves under the preview base path.
 *
 * Prompts ask the model to generate its key images and to point every other
 * slot at the neutral placeholder, but models skip that often enough that a
 * finished build can ship `<img src="/images/hero.webp">` with no hero.webp
 * on disk. This step runs after the model finishes and before the bundle and
 * QA, so it never depends on the model having followed instructions:
 *
 * - a missing image is generated (capped per build, first references first),
 *   and otherwise pointed at the scaffold's placeholder.svg;
 * - root-absolute URLs to existing images are rewritten to the form the
 *   scaffold resolves (see imageAssetPaths.js);
 * - on first builds only, image tags the model pointed at placeholder.svg
 *   on purpose but described (placeholder prompt or real alt text) are
 *   filled with generated images from the same cap, after missing files.
 *   Follow-ups never touch them: the user may be keeping them.
 *
 * `data-codebase-placeholder-*` attributes are never removed, so the preview
 * keeps offering click-to-generate on slots that fell back.
 */
import { promises as fs } from 'fs';
import path from 'path';

import { finalizeImagePrompt, subjectFromAppDescription } from '../../lib/imagePrompt.js';
import { PLACEHOLDER_SVG, ensurePlaceholderAsset, placeholderAssetFor } from '../imagePlaceholder.js';
import { diskPathForImageUrl, imageServingStyleFor, imageSrcFor } from './imageAssetPaths.js';

export const MAX_BUILD_IMAGES = 4;
const DEFAULT_BUDGET_MS = 90_000;
const MAX_SOURCE_FILES = 400;
const MAX_SOURCE_BYTES = 512 * 1024;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
const SOURCE_EXTS = new Set(['.html', '.htm', '.jsx', '.tsx', '.js', '.ts', '.mjs', '.svelte', '.vue', '.astro', '.md', '.mdx', '.css']);
const SCRIPT_EXTS = new Set(['.jsx', '.tsx', '.js', '.ts', '.mjs', '.svelte', '.vue', '.astro']);
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', 'out', '.next', '.git', '.svelte-kit', '.codebase',
  '.vercel', '.astro', 'coverage', 'vendor', '__tests__', 'test', 'tests',
]);
const SKIP_FILE_RE = /(?:\.(?:test|spec|d)\.[a-z]+$)|(?:^|\/)preview-inspector\.js$|\.config\.[a-z]+$/i;

// Sizes the generate_image tool accepts (width x height).
const TOOL_SIZES = [[1024, 1024], [1216, 832], [1152, 896], [1344, 768], [1536, 640]];

const IMG_TAG_RE = /<(?:img|Image)\b[^>]*?\/?>/g;
const SRC_ATTR_RE = /(?:^|\s)src\s*=\s*(?:(["'])(?<q>[^"']*)\1|\{\s*(["'`])(?<j>[^"'`$]*)\3\s*\})/d;
const URL_FN_RE = /url\(\s*(["']?)(?<u>[^"')\s]+)\1\s*\)/dg;
const MD_IMAGE_RE = /!\[(?<alt>[^\]]*)\]\(\s*<?(?<u>[^)\s>]+)/dg;
const LITERAL_RE = /(["'`])(?<u>(?:\.{0,2}\/)?[\w\-./@%]*\/[\w\-.@%]+\.(?:png|jpe?g|webp|gif|avif|svg))\1/dgi;
const IMPORT_CONTEXT_RE = /(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*$/;

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:(["'])([^"']*)\\1|\\{\\s*(["'\`])([^"'\`]*)\\3\\s*\\})`));
  return m ? (m[2] ?? m[4] ?? '') : '';
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

async function exists(full) {
  try {
    const stat = await fs.stat(full);
    return stat.isFile();
  } catch {
    return false;
  }
}

/** Source files a page could reference images from, entry files first. */
async function listSourceFiles(projectDir) {
  const out = [];
  async function walk(dir) {
    if (out.length >= MAX_SOURCE_FILES) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= MAX_SOURCE_FILES) return;
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = toPosix(path.relative(projectDir, full));
      if (!SOURCE_EXTS.has(path.extname(entry.name).toLowerCase()) || SKIP_FILE_RE.test(rel)) continue;
      out.push(rel);
    }
  }
  await walk(projectDir);
  const rank = (rel) => {
    if (/^index\.html?$/i.test(rel)) return 0;
    if (/^(?:src\/App\.[a-z]+|app\/page\.[a-z]+|src\/main\.[a-z]+)$/i.test(rel)) return 1;
    return 2;
  };
  return out.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Local image references in one source file, in source order.
 * @returns {Array<{start: number, end: number, url: string, alt: string, placeholder: object|null}>}
 */
export function findImageReferences(source, relPath) {
  const ext = path.extname(relPath).toLowerCase();
  const refs = [];
  const taken = [];
  const overlaps = (s, e) => taken.some(([ts, te]) => s < te && e > ts);
  const push = (ref) => {
    if (!IMAGE_EXT_RE.test(ref.url.split(/[?#]/)[0]) || overlaps(ref.start, ref.end)) return;
    taken.push([ref.start, ref.end]);
    refs.push(ref);
  };

  if (ext !== '.css' && ext !== '.md' && ext !== '.mdx') {
    const tagSpans = [];
    for (const tag of source.matchAll(IMG_TAG_RE)) {
      // Nothing else inside an image tag is a reference to rewrite; in
      // particular data-codebase-placeholder-path must keep its disk path.
      tagSpans.push([tag.index, tag.index + tag[0].length]);
      const m = SRC_ATTR_RE.exec(tag[0]);
      if (!m) continue;
      const group = m.groups.q !== undefined ? 'q' : 'j';
      const [s, e] = m.indices.groups[group];
      const placeholderPath = attr(tag[0], 'data-codebase-placeholder-path');
      push({
        start: tag.index + s,
        end: tag.index + e,
        url: m.groups[group],
        alt: attr(tag[0], 'alt'),
        tag: true,
        placeholder: placeholderPath || attr(tag[0], 'data-codebase-placeholder-prompt')
          ? {
              path: placeholderPath,
              prompt: attr(tag[0], 'data-codebase-placeholder-prompt'),
              width: Number(attr(tag[0], 'data-codebase-placeholder-width')) || 0,
              height: Number(attr(tag[0], 'data-codebase-placeholder-height')) || 0,
            }
          : null,
      });
    }
    taken.push(...tagSpans);
  }
  if (ext === '.md' || ext === '.mdx') {
    for (const m of source.matchAll(MD_IMAGE_RE)) {
      const [s, e] = m.indices.groups.u;
      push({ start: s, end: e, url: m.groups.u, alt: m.groups.alt, placeholder: null });
    }
  }
  for (const m of source.matchAll(URL_FN_RE)) {
    const [s, e] = m.indices.groups.u;
    push({ start: s, end: e, url: m.groups.u, alt: '', placeholder: null });
  }
  if (SCRIPT_EXTS.has(ext)) {
    for (const m of source.matchAll(LITERAL_RE)) {
      const lineStart = source.lastIndexOf('\n', m.index) + 1;
      if (IMPORT_CONTEXT_RE.test(source.slice(lineStart, m.index))) continue;
      const [s, e] = m.indices.groups.u;
      push({ start: s, end: e, url: m.groups.u, alt: '', placeholder: null });
    }
  }
  return refs.sort((a, b) => a.start - b.start);
}

/** Closest size the image tool accepts for a requested aspect ratio. */
export function toolImageSize(width, height) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return { width: 1216, height: 832 };
  const exact = TOOL_SIZES.find(([tw, th]) => tw === w && th === h);
  if (exact) return { width: exact[0], height: exact[1] };
  const ratio = w / h;
  let best = TOOL_SIZES[0];
  for (const size of TOOL_SIZES) {
    if (Math.abs(Math.log(size[0] / size[1] / ratio)) < Math.abs(Math.log(best[0] / best[1] / ratio))) best = size;
  }
  return { width: best[0], height: best[1] };
}

/**
 * The generator prompt for a slot. A model-written prompt passes through
 * (the generate_image tool sanitizes it). An inferred one names the slot and
 * the app's real-world subject only: the app description itself says
 * "booking site", and image models draw exactly that.
 */
function promptFor(slot, context) {
  if (slot.prompt) return slot.prompt.slice(0, 600);
  const name = path.basename(slot.target).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  const subject = String(slot.alt || name || 'image').replace(/\s+/g, ' ').trim();
  const setting = subjectFromAppDescription(context);
  const grounded = setting && !subject.toLowerCase().includes(setting.toLowerCase())
    ? `${subject} at ${setting}`
    : subject;
  return finalizeImagePrompt(grounded);
}

const GENERIC_ALT_RE = /^(?:an?\s+)?(?:image|img|photo|picture|placeholder|graphic|icon|logo|thumbnail|banner)s?(?:\s*\d+)?$/i;

/** Alt text that says what the image shows, not just that it is one. */
function meaningfulAlt(alt) {
  const text = String(alt || '').replace(/\s+/g, ' ').trim();
  return text.length >= 4 && /[a-z]{3}/i.test(text) && !GENERIC_ALT_RE.test(text) && !/placeholder/i.test(text);
}

function slugFor(text) {
  const slug = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .split('-').slice(0, 6).join('-').slice(0, 48).replace(/-+$/, '');
  return slug || 'image';
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), Math.max(0, ms)); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Generate or replace every missing image the project's source references
 * and make every reference resolvable. Never throws on generator failure.
 *
 * @param {object} opts
 * @param {string} opts.projectDir
 * @param {string} opts.scaffoldId
 * @param {(req: {prompt: string, path: string, width: number, height: number}) => Promise<boolean>} [opts.generateImage]
 * @param {(event: string, payload: object) => void} [opts.sendAll]
 * @param {number} [opts.maxImages]
 * @param {number} [opts.budgetMs]
 * @param {string} [opts.context] what the app is; only its real-world subject
 *   reaches inferred prompts
 * @param {boolean} [opts.fillPlaceholders] first builds: also generate images
 *   for described tags that point at the scaffold's placeholder.svg
 */
export async function ensureBuildImageAssets({
  projectDir,
  scaffoldId,
  generateImage = null,
  sendAll = () => {},
  log = null,
  maxImages = MAX_BUILD_IMAGES,
  budgetMs = DEFAULT_BUDGET_MS,
  context = '',
  fillPlaceholders = false,
}) {
  const result = { generated: [], placeholders: [], copied: [], rewritten: 0, filesChanged: [] };
  const style = imageServingStyleFor(scaffoldId);
  const platformPlaceholder = placeholderAssetFor(scaffoldId);
  if (!projectDir || !style || !platformPlaceholder) return result;

  const files = await listSourceFiles(projectDir);
  const existsCache = new Map();
  const fileExists = async (rel) => {
    if (!existsCache.has(rel)) existsCache.set(rel, await exists(path.join(projectDir, rel)));
    return existsCache.get(rel);
  };

  const scanned = [];
  const slots = new Map();
  // Where a placeholder tag's generated image goes: its declared path when
  // that names a raster, else images/<slug>.webp next to placeholder.svg.
  const fillTargetFor = async (ref) => {
    const declared = ref.placeholder?.path
      ? diskPathForImageUrl(scaffoldId, `/${ref.placeholder.path.replace(/^\.?\/+/, '').replace(/^public\//, '')}`, 'index.js')
      : null;
    if (declared && IMAGE_EXT_RE.test(declared) && !/\.svg$/i.test(declared)) return declared;
    const dir = path.posix.dirname(platformPlaceholder.file);
    const base = slugFor(ref.placeholder?.prompt || ref.alt);
    for (let i = 1; ; i += 1) {
      const candidate = `${dir}/${base}${i === 1 ? '' : `-${i}`}.webp`;
      const taken = slots.get(candidate);
      if (taken && taken.prompt === (ref.placeholder?.prompt || '') && taken.alt === ref.alt) return candidate;
      if (!taken && !(await fileExists(candidate))) return candidate;
    }
  };
  for (const rel of files) {
    const full = path.join(projectDir, rel);
    let source;
    try {
      if ((await fs.stat(full)).size > MAX_SOURCE_BYTES) continue;
      source = await fs.readFile(full, 'utf-8');
    } catch {
      continue;
    }
    const refs = [];
    for (const ref of findImageReferences(source, rel)) {
      const diskPath = diskPathForImageUrl(scaffoldId, ref.url, rel);
      if (!diskPath) continue;
      if (await fileExists(diskPath)) {
        const fillable = fillPlaceholders && ref.tag && diskPath === platformPlaceholder.file
          && (ref.placeholder?.prompt || meaningfulAlt(ref.alt));
        if (!fillable) {
          refs.push({ ...ref, diskPath, missing: false });
          continue;
        }
        const target = await fillTargetFor(ref);
        if (!slots.has(target)) {
          slots.set(target, {
            target,
            prompt: ref.placeholder?.prompt || '',
            alt: ref.alt || '',
            width: ref.placeholder?.width || 0,
            height: ref.placeholder?.height || 0,
            resolved: null,
            fillOnly: true,
          });
        }
        refs.push({ ...ref, diskPath, missing: false, fill: slots.get(target) });
        continue;
      }
      let target = diskPath;
      const declared = ref.placeholder?.path
        ? diskPathForImageUrl(scaffoldId, `/${ref.placeholder.path.replace(/^\.?\/+/, '').replace(/^public\//, '')}`, 'index.js')
        : null;
      if (declared && IMAGE_EXT_RE.test(declared)) target = declared;
      if (!slots.has(target)) {
        slots.set(target, {
          target,
          prompt: ref.placeholder?.prompt || '',
          alt: ref.alt || '',
          width: ref.placeholder?.width || 0,
          height: ref.placeholder?.height || 0,
          resolved: null,
        });
      }
      const slot = slots.get(target);
      slot.fillOnly = false;
      if (!slot.prompt && ref.placeholder?.prompt) slot.prompt = ref.placeholder.prompt;
      if (!slot.alt && ref.alt) slot.alt = ref.alt;
      refs.push({ ...ref, diskPath, missing: true, slot });
    }
    if (refs.length) scanned.push({ rel, full, source, refs });
  }

  // Decide what each missing image becomes, first references first; then
  // fill placeholder tags (source order, hero first) from what is left.
  const pending = [];
  const ordered = [...slots.values()].sort((a, b) => Number(!!a.fillOnly) - Number(!!b.fillOnly));
  for (const slot of ordered) {
    if (await fileExists(slot.target)) {
      slot.resolved = slot.target;
    } else if (slot.fillOnly) {
      if (generateImage && pending.length < maxImages) pending.push(slot);
    } else if (/\.svg$/i.test(slot.target)) {
      // A generated raster can't live at a .svg path; the neutral SVG can.
      try {
        await fs.mkdir(path.dirname(path.join(projectDir, slot.target)), { recursive: true });
        await fs.writeFile(path.join(projectDir, slot.target), PLACEHOLDER_SVG, 'utf-8');
        slot.resolved = slot.target;
        result.copied.push(slot.target);
      } catch { /* falls back below */ }
    } else if (generateImage && pending.length < maxImages) {
      pending.push(slot);
    }
  }

  if (pending.length > 0) {
    sendAll('progress', {
      message: `Generating ${pending.length} image${pending.length === 1 ? '' : 's'}…`,
      data: 'build-images',
    });
    // All of a build's images (at most maxImages) render at once under one
    // budget: the generator is a remote service, so the images finish in
    // about the time of the slowest one instead of their sum. Each slot
    // settles on its own; a failure or timeout costs only that image.
    const deadline = Date.now() + budgetMs;
    const outcomes = await Promise.allSettled(pending.map(async (slot) => {
      const size = toolImageSize(slot.width, slot.height);
      const ok = await withTimeout(
        Promise.resolve(generateImage({ prompt: promptFor(slot, context), path: slot.target, ...size })),
        deadline - Date.now(),
      );
      return ok === true && await exists(path.join(projectDir, slot.target));
    }));
    // Report in reference order, not completion order.
    pending.forEach((slot, index) => {
      const outcome = outcomes[index];
      if (outcome.status === 'rejected') {
        log?.warn?.('build image generation failed', { path: slot.target, error: outcome.reason?.message });
        return;
      }
      if (outcome.value !== true) return;
      slot.resolved = slot.target;
      result.generated.push(slot.target);
    });
  }

  let placeholderAsset = null;
  for (const slot of slots.values()) {
    // A placeholder tag that got no image simply stays on placeholder.svg.
    if (slot.resolved || slot.fillOnly) continue;
    placeholderAsset = placeholderAsset || await ensurePlaceholderAsset(projectDir, scaffoldId);
    if (!placeholderAsset) continue;
    slot.resolved = placeholderAsset.file;
    result.placeholders.push(slot.target);
  }

  for (const file of scanned) {
    const edits = [];
    for (const ref of file.refs) {
      const [bare, suffix = ''] = ref.url.split(/(?=[?#])/);
      let next = null;
      if (ref.fill?.resolved) {
        next = imageSrcFor(scaffoldId, ref.fill.resolved, file.rel);
      } else if (ref.missing) {
        if (!ref.slot.resolved) continue;
        const src = imageSrcFor(scaffoldId, ref.slot.resolved, file.rel);
        next = src && `${src}${ref.slot.resolved === ref.slot.target ? suffix : ''}`;
      } else if (bare.startsWith('/')) {
        const src = imageSrcFor(scaffoldId, ref.diskPath, file.rel);
        next = src && `${src}${suffix}`;
      }
      if (next && next !== ref.url) edits.push({ start: ref.start, end: ref.end, text: next });
    }
    if (!edits.length) continue;
    let out = file.source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
    }
    try {
      await fs.writeFile(file.full, out, 'utf-8');
      result.rewritten += edits.length;
      result.filesChanged.push(file.rel);
    } catch (err) {
      log?.warn?.('build image reference rewrite failed', { file: file.rel, error: err?.message });
    }
  }

  if (result.placeholders.length > 0) {
    sendAll('progress', {
      message: `${result.placeholders.length} image${result.placeholders.length === 1 ? '' : 's'} left as placeholders — click one in the preview to generate it.`,
      data: 'build-images-placeholder',
    });
  }
  if (slots.size > 0 || result.rewritten > 0) {
    log?.info?.('build-image-assets', {
      scaffoldId,
      missing: [...slots.values()].filter((slot) => !slot.fillOnly).length,
      filled: [...slots.values()].filter((slot) => slot.fillOnly && slot.resolved).length,
      generated: result.generated.length,
      placeholders: result.placeholders.length,
      copied: result.copied.length,
      rewritten: result.rewritten,
    });
  }
  return result;
}
