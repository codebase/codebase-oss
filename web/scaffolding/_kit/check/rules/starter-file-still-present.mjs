// @ts-check
/**
 * starter-file-still-present — the scaffold's demo files are still the
 * scaffold's bytes. A manifest lists the files the model is expected to
 * replace under `starterFiles` (the demo page, the example feature); when a
 * project is created the platform fingerprints them into
 * `.codebase/starter-files.json`, and this rule warns for every listed file
 * that is still byte-identical. The first listed file is the root the user
 * sees first, so the engine's "untouched starter" gate reads the same
 * fingerprint instead of matching heading text.
 *
 * Also warns (`starter-copy-present`) when a source file carries template or
 * placeholder copy from the shared denylist — the text a user must never see.
 *
 * Both are warnings: they never fail the check, they tell the model what is
 * left to do.
 */
import { createHash } from 'node:crypto';
import { stripComments } from '../lib.mjs';
import { findStarterCopy } from '../starter-copy.mjs';

export const STARTER_FINGERPRINT_REL = '.codebase/starter-files.json';
const COPY_SOURCE_RE = /\.(?:html?|[cm]?[jt]sx?|svelte|vue|astro)$/i;

/** @param {string} source */
export function fingerprint(source) {
  return `sha256:${createHash('sha256').update(source).digest('hex')}`;
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function starterFileStillPresent(ctx) {
  const recorded = ctx.readJson(STARTER_FINGERPRINT_REL);
  const files = recorded && typeof recorded.files === 'object' ? recorded.files : {};
  const entries = Object.entries(files);
  entries.forEach(([file, hash], index) => {
    if (!ctx.exists(file) || fingerprint(ctx.read(file)) !== hash) return;
    ctx.warn(
      'starter-file-still-present',
      index === 0
        ? `${file} is still the scaffold's starter page — the user opens on demo content.`
        : `${file} is still the scaffold's example file.`,
      file,
      index === 0
        ? 'Replace it with the requested product\'s first screen; keep the shape (imports, render/disposer or component export) and change the content.'
        : 'Replace it with the product\'s own feature, or delete it and its import if the product does not need it.',
    );
  });

  for (const file of ctx.walk('.').filter((f) => COPY_SOURCE_RE.test(f) && !f.startsWith('vendor/'))) {
    const phrase = findStarterCopy(stripComments(ctx.read(file)));
    if (!phrase) continue;
    ctx.warn(
      'starter-copy-present',
      `${file} contains template copy ("${phrase}") that a user would see.`,
      file,
      'Replace placeholder text with the product\'s real content.',
    );
  }
}
