// @ts-check
/**
 * binary-assets — a procedural scaffold ships no image, audio or model files
 * anywhere in the tree; visuals are drawn and audio is synthesised.
 *
 * Options:
 *   medium  what replaces assets, for the message ("canvas shapes + synth SFX")
 *   hint    how to do it instead
 *   ignore  top-level directories to leave alone (e.g. ['vendor'])
 */
import { BINARY_ASSET_RE } from '../lib.mjs';

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ medium?: string, hint?: string, ignore?: string[] }} options
 */
export default function binaryAssets(ctx, options = {}) {
  const medium = options.medium || 'generated geometry + synth SFX';
  const ignore = (options.ignore || []).map((dir) => `${dir.replace(/\/+$/, '')}/`);
  for (const file of ctx.walk('.')) {
    if (ignore.some((prefix) => file.startsWith(prefix))) continue;
    if (!BINARY_ASSET_RE.test(file)) continue;
    ctx.error(
      'binary-asset',
      `Binary asset "${file}" is not allowed — this scaffold is procedural (${medium}) only.`,
      file,
      options.hint,
    );
  }
}
