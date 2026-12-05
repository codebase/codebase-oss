/**
 * Neutral image placeholder asset.
 *
 * Image slots the model does not fill with a generated image carry
 * `data-codebase-placeholder-*` attributes so the preview can offer
 * click-to-generate. Those tags must still have a working `src`: a src-less
 * `<img>` renders as a broken box outside our preview (exports, deploys) and
 * `next/image` throws without one. Every web scaffold gets one small local
 * SVG to point at, and exports rewrite any src-less placeholder to it (or to
 * the image the user already generated for that slot).
 */
import { promises as fs } from 'fs';
import path from 'path';
import { imageServingStyleFor } from './build/imageAssetPaths.js';

export const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Image placeholder">
  <rect width="1200" height="800" fill="#e7e5e4"/>
  <rect x="24" y="24" width="1152" height="752" rx="20" fill="none" stroke="#d6d3d1" stroke-width="4"/>
  <g transform="translate(540 330)" fill="none" stroke="#a8a29e" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
    <rect x="0" y="0" width="120" height="100" rx="12"/>
    <circle cx="36" cy="32" r="12"/>
    <path d="M8 92l36-38 26 26 18-16 28 28"/>
  </g>
</svg>
`;

export const PUBLIC_PLACEHOLDER_ASSET = Object.freeze({ file: 'public/images/placeholder.svg', src: '/images/placeholder.svg' });
export const STATIC_PLACEHOLDER_ASSET = Object.freeze({ file: 'assets/placeholder.svg', src: 'assets/placeholder.svg' });

/**
 * Where a scaffold's placeholder lives. Game scaffolds ship zero binary
 * assets by contract, so they get none.
 *
 * @param {string|undefined|null} scaffoldId
 * @returns {{file: string, src: string} | null}
 */
export function placeholderAssetFor(scaffoldId) {
  switch (imageServingStyleFor(scaffoldId)) {
    case 'static': return STATIC_PLACEHOLDER_ASSET;
    case 'vite':
    case 'next': return PUBLIC_PLACEHOLDER_ASSET;
    default: return null;
  }
}

/** Write the scaffold's placeholder file when missing. Never throws. */
export async function ensurePlaceholderAsset(projectDir, scaffoldId) {
  const asset = placeholderAssetFor(scaffoldId);
  if (!projectDir || !asset) return null;
  const full = path.join(projectDir, asset.file);
  try {
    await fs.access(full);
    return asset;
  } catch { /* create below */ }
  try {
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, PLACEHOLDER_SVG, 'utf-8');
    return asset;
  } catch {
    return null;
  }
}

const IMG_TAG_RE = /<(img|Image)\b([^>]*?)(\/?)>/g;
const PLACEHOLDER_PATH_RE = /\bdata-codebase-placeholder-path\s*=\s*(["'])([^"']*)\1/;
const SRC_ATTR_RE = /(^|\s)src\s*=\s*(?:(["'])([^"']*)\2|\{)/;

/** Browser URL for an on-disk image path (`public/` is served at the root). */
export function browserUrlFor(relPath) {
  const clean = String(relPath || '').replace(/^\.?\/+/, '');
  return clean.startsWith('public/') ? `/${clean.slice('public/'.length)}` : clean;
}

/**
 * Give every placeholder image tag a usable `src`: the generated image for
 * that slot when it exists, otherwise the neutral placeholder file. Tags
 * with a dynamic (`src={...}`) or real src are left alone.
 *
 * @param {string} source
 * @param {{ exists: (relPath: string) => boolean, defaultAsset?: {file: string, src: string} }} opts
 * @returns {{ source: string, usedAssets: Array<{file: string, src: string}> }}
 */
export function rewritePlaceholderImages(source, { exists, defaultAsset = PUBLIC_PLACEHOLDER_ASSET }) {
  const used = new Map();
  if (typeof source !== 'string' || !source.includes('data-codebase-placeholder-')) {
    return { source, usedAssets: [] };
  }
  const out = source.replace(IMG_TAG_RE, (tag, name, attrs, selfClose) => {
    if (!attrs.includes('data-codebase-placeholder-')) return tag;
    const slotPath = attrs.match(PLACEHOLDER_PATH_RE)?.[2] || '';
    const asset = slotPath
      ? (slotPath.replace(/^\.?\/+/, '').startsWith('public/') ? PUBLIC_PLACEHOLDER_ASSET : STATIC_PLACEHOLDER_ASSET)
      : defaultAsset;
    const srcMatch = attrs.match(SRC_ATTR_RE);
    if (srcMatch && srcMatch[0].trimEnd().endsWith('{')) return tag;
    const currentSrc = srcMatch ? srcMatch[3] : '';
    const generated = slotPath && exists(slotPath.replace(/^\.?\/+/, '')) ? browserUrlFor(slotPath) : '';
    let nextSrc;
    if (generated && (!currentSrc || currentSrc === asset.src)) nextSrc = generated;
    else if (!currentSrc) nextSrc = asset.src;
    else {
      if (currentSrc === asset.src) used.set(asset.file, asset);
      return tag;
    }
    if (nextSrc === asset.src) used.set(asset.file, asset);
    const nextAttrs = srcMatch
      ? attrs.replace(SRC_ATTR_RE, `$1src="${nextSrc}"`)
      : ` src="${nextSrc}"${attrs}`;
    return `<${name}${nextAttrs}${selfClose}>`;
  });
  return { source: out, usedAssets: [...used.values()] };
}
