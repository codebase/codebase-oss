/**
 * Farcaster domain manifest for a published Base app.
 *
 * A generated Base app ships mini-app ready (ready(), fc:miniapp embed) but
 * the manifest at /.well-known/farcaster.json is bound to the domain it is
 * served from, so it cannot live in the scaffold: this module builds it at
 * publish time for `<projectId>.codebase.guru` from project metadata, within
 * the limits of the Farcaster spec (name ≤ 32, subtitle ≤ 30, description
 * ≤ 170, ≤ 5 lowercase tags ≤ 20 chars, 1024² PNG icon without alpha, 200²
 * splash, 3:2 embed image). The one thing the platform cannot produce is the
 * `accountAssociation`: the owner signs it with their own Farcaster account
 * and pastes it in; it is only included when stored and only when its
 * payload names this exact domain.
 *
 * Pure except for the image renderers, which load sharp lazily.
 */
import { promises as fs } from 'fs';
import path from 'path';

export const FARCASTER_MANIFEST_PATH = '.well-known/farcaster.json';
/** Farcaster's manifest tool: the owner enters the domain and signs with their account. */
export const FARCASTER_MANIFEST_TOOL_URL = 'https://farcaster.xyz/~/developers/mini-apps/manifest';
export const BASE_MAINNET_CAIP2 = 'eip155:8453';
export const SPLASH_BACKGROUND_COLOR = '#08090b';

const CATEGORY_BY_RECIPE = Object.freeze({
  payments: 'finance',
  social: 'social',
  game: 'games',
  mint: 'art-creativity',
});
const SUBTITLE_BY_RECIPE = Object.freeze({
  payments: 'Pay on Base',
  social: 'Onchain social on Base',
  game: 'Play and score on Base',
  mint: 'Mint on Base',
});
const LIMITS = Object.freeze({ name: 32, subtitle: 30, description: 170, tag: 20, tags: 5, buttonTitle: 32, ogTitle: 30, ogDescription: 100 });

// The spec's "simple string": no emoji, none of @#$%^&*+=/\|~«», no repeated
// punctuation. Mirrors @farcaster/miniapp-core's createSimpleStringSchema.
const EMOJI_RE = /[\u{1F300}-\u{1F9FF}]|[\u{2702}-\u{27B0}]|[\u{2600}-\u{26FF}]|[\u{2B00}-\u{2BFF}]/gu;
const SPECIAL_RE = /[@#$%^&*+=/\\|~«»]/g;
const REPEATED_PUNCTUATION_RE = /(!{2,}|\?{2,}|-{2,})/g;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_ASSOCIATION_PART = 8192;

export function primaryCategoryForRecipe(recipe) {
  return CATEGORY_BY_RECIPE[recipe] || 'utility';
}

/** The ≤ 30 character tagline/subtitle a recipe ships with; the Base.dev listing reuses it. */
export function taglineForRecipe(recipe) {
  return SUBTITLE_BY_RECIPE[recipe] || 'Built on Base';
}

/** Clamp free text to a spec "simple string" of at most `max` characters. */
export function simpleString(value, max) {
  const cleaned = String(value ?? '')
    .replace(EMOJI_RE, '')
    .replace(SPECIAL_RE, ' ')
    .replace(REPEATED_PUNCTUATION_RE, (match) => match[0])
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= max) return cleaned;
  const cut = cleaned.slice(0, max);
  const atWord = cut.lastIndexOf(' ');
  return (atWord > max * 0.6 ? cut.slice(0, atWord) : cut).replace(/[\s,;:.!?-]+$/, '');
}

function tag(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, LIMITS.tag);
}

export function manifestUrlFor(hostname) {
  return `https://${hostname}/${FARCASTER_MANIFEST_PATH}`;
}

/**
 * @param {object} input
 * @param {string} input.hostname     the published FQDN the manifest is served from
 * @param {string} input.name         project name (clamped to 32)
 * @param {string} [input.description] free text (the first prompt is fine)
 * @param {string|null} [input.recipe] payments | social | game | mint
 * @param {string} input.iconUrl      1024² PNG, no alpha
 * @param {string} [input.splashImageUrl] 200² image
 * @param {string} [input.embedImageUrl]  3:2 image behind the launch button
 * @param {string|null} [input.ogImageUrl] 1200×630 social card
 * @param {{header:string,payload:string,signature:string}|null} [input.accountAssociation]
 */
export function buildFarcasterManifest({
  hostname, name, description, recipe = null, iconUrl, splashImageUrl, embedImageUrl, ogImageUrl = null, accountAssociation = null,
}) {
  const siteUrl = `https://${hostname}`;
  const appName = simpleString(name, LIMITS.name) || 'Base App';
  const subtitle = simpleString(taglineForRecipe(recipe), LIMITS.subtitle);
  const fallbackDescription = `${appName}: ${recipe ? `a ${recipe} app` : 'an app'} on Base. Connect a wallet and act onchain.`;
  const summary = simpleString(description || fallbackDescription, LIMITS.description) || simpleString(fallbackDescription, LIMITS.description);
  const tags = [...new Set(['base', 'onchain', recipe].map(tag).filter(Boolean))].slice(0, LIMITS.tags);

  const miniapp = {
    version: '1',
    name: appName,
    homeUrl: `${siteUrl}/`,
    iconUrl,
    ...(splashImageUrl ? { splashImageUrl } : {}),
    splashBackgroundColor: SPLASH_BACKGROUND_COLOR,
    ...(embedImageUrl ? { imageUrl: embedImageUrl, buttonTitle: `Open ${appName}`.slice(0, LIMITS.buttonTitle) } : {}),
    subtitle,
    description: summary,
    primaryCategory: primaryCategoryForRecipe(recipe),
    tags,
    ...(ogImageUrl ? { heroImageUrl: ogImageUrl, ogImageUrl } : {}),
    tagline: subtitle,
    ogTitle: simpleString(appName, LIMITS.ogTitle),
    ogDescription: simpleString(summary, LIMITS.ogDescription),
    requiredChains: [BASE_MAINNET_CAIP2],
    canonicalDomain: hostname,
  };

  return {
    ...(accountAssociation ? { accountAssociation } : {}),
    miniapp,
    // Older clients read `frame`; the spec requires both to be identical.
    frame: miniapp,
  };
}

function decodeJsonPart(part) {
  try {
    const parsed = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Check a pasted account association before storing it: three base64url
 * parts (a JSON Farcaster Signature), a header naming a Farcaster id, and a
 * payload whose `domain` is exactly the hostname the manifest is served from.
 * The signature itself is verified by Farcaster clients against the fid's
 * custody/auth key; the platform has no reason to hold those keys.
 * @returns {{ ok: true, fid: number, domain: string } | { ok: false, error: string }}
 */
export function validateAccountAssociation(association, hostname) {
  if (!association || typeof association !== 'object') {
    return { ok: false, error: 'Paste the accountAssociation object with header, payload and signature.' };
  }
  for (const field of ['header', 'payload', 'signature']) {
    const value = association[field];
    if (typeof value !== 'string' || !value || value.length > MAX_ASSOCIATION_PART || !BASE64URL_RE.test(value)) {
      return { ok: false, error: `${field} must be a base64url string.` };
    }
  }
  const header = decodeJsonPart(association.header);
  if (!header || !Number.isInteger(header.fid) || header.fid <= 0) {
    return { ok: false, error: 'header does not decode to a Farcaster signature header with a fid.' };
  }
  const payload = decodeJsonPart(association.payload);
  const domain = typeof payload?.domain === 'string' ? payload.domain.trim().toLowerCase() : '';
  if (!domain) return { ok: false, error: 'payload does not decode to an object with a domain.' };
  if (domain !== String(hostname).toLowerCase()) {
    return { ok: false, error: `payload.domain is "${domain}" but this site is served from "${hostname}". Sign the manifest for ${hostname}.` };
  }
  return { ok: true, fid: header.fid, domain };
}

/** Only an association signed for this exact domain goes into the manifest. */
export function usableAccountAssociation(association, hostname) {
  const verdict = validateAccountAssociation(association, hostname);
  return verdict.ok ? { header: association.header, payload: association.payload, signature: association.signature } : null;
}

// ── Images ───────────────────────────────────────────────────────────────

function escapeXml(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function monogram(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const letters = words.length >= 2 ? words[0][0] + words[1][0] : (words[0] || 'B').slice(0, 2);
  return letters.toUpperCase();
}

async function svgToPng(svg) {
  const { default: sharp } = await import('sharp');
  // flatten: Farcaster wants the icon without an alpha channel.
  return sharp(Buffer.from(svg)).flatten({ background: SPLASH_BACKGROUND_COLOR }).png().toBuffer();
}

/** 1024×1024 opaque PNG: Base-blue mark with the app's monogram. */
export async function renderMiniAppIcon({ name, size = 1024 }) {
  const letters = escapeXml(monogram(name));
  const fontSize = letters.length > 1 ? size * 0.4 : size * 0.5;
  return svgToPng(`
<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${size}" height="${size}" fill="${SPLASH_BACKGROUND_COLOR}"/>
  <rect x="${size * 0.12}" y="${size * 0.12}" width="${size * 0.76}" height="${size * 0.76}" rx="${size * 0.2}" fill="#0052ff"/>
  <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" font-family="Inter, Helvetica, Arial, sans-serif" font-weight="700" font-size="${fontSize}" fill="#ffffff">${letters}</text>
</svg>`);
}

/** 1200×800 (3:2) PNG for the fc:miniapp embed behind the launch button. */
export async function renderMiniAppEmbed({ name, hostname }) {
  const title = escapeXml(simpleString(name, 40) || 'Base App');
  return svgToPng(`
<svg width="1200" height="800" viewBox="0 0 1200 800" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="800" fill="${SPLASH_BACKGROUND_COLOR}"/>
  <circle cx="600" cy="-120" r="560" fill="#0052ff" fill-opacity="0.22"/>
  <rect x="96" y="320" width="120" height="120" rx="32" fill="#0052ff"/>
  <text x="96" y="560" font-family="Inter, Helvetica, Arial, sans-serif" font-size="84" font-weight="800" fill="#f6f8fb">${title}</text>
  <text x="96" y="640" font-family="Inter, Helvetica, Arial, sans-serif" font-size="34" fill="#98a2b3">Built on Base · ${escapeXml(hostname)}</text>
</svg>`);
}

async function pngMetadata(file) {
  try {
    const { default: sharp } = await import('sharp');
    const bytes = await fs.readFile(file);
    const meta = await sharp(bytes).metadata();
    return { bytes, width: meta.width || 0, height: meta.height || 0, hasAlpha: Boolean(meta.hasAlpha), format: meta.format };
  } catch {
    return null;
  }
}

/**
 * Decide the manifest images for a built Base app. A 1024² `icon.png`, a
 * `splash.png` or an `embed.png` the build already ships are used as they
 * are (an icon with alpha is flattened into a sibling file); anything missing
 * is rendered and returned as an extra file to upload with the site.
 *
 * @param {{ outDir: string, hostname: string, name: string }} input
 * @returns {Promise<{ iconUrl: string, splashImageUrl: string, embedImageUrl: string, extraFiles: Array<{ relativePath: string, content: Buffer, contentType: string }> }>}
 */
export async function prepareMiniAppImages({ outDir, hostname, name }) {
  const siteUrl = `https://${hostname}`;
  const extraFiles = [];
  const png = (relativePath, content) => extraFiles.push({ relativePath, content, contentType: 'image/png' });

  let iconUrl;
  let iconBytes;
  const shipped = await pngMetadata(path.join(outDir, 'icon.png'));
  if (shipped && shipped.format === 'png' && shipped.width === 1024 && shipped.height === 1024) {
    if (shipped.hasAlpha) {
      const { default: sharp } = await import('sharp');
      iconBytes = await sharp(shipped.bytes).flatten({ background: SPLASH_BACKGROUND_COLOR }).png().toBuffer();
      png('farcaster-icon.png', iconBytes);
      iconUrl = `${siteUrl}/farcaster-icon.png`;
    } else {
      iconBytes = shipped.bytes;
      iconUrl = `${siteUrl}/icon.png`;
    }
  } else {
    iconBytes = await renderMiniAppIcon({ name });
    png('farcaster-icon.png', iconBytes);
    iconUrl = `${siteUrl}/farcaster-icon.png`;
  }

  const splashExists = await fs.stat(path.join(outDir, 'splash.png')).then((s) => s.isFile()).catch(() => false);
  if (!splashExists) {
    const { default: sharp } = await import('sharp');
    png('splash.png', await sharp(iconBytes).resize(200, 200).png().toBuffer());
  }

  const embedExists = await fs.stat(path.join(outDir, 'embed.png')).then((s) => s.isFile()).catch(() => false);
  if (!embedExists) png('embed.png', await renderMiniAppEmbed({ name, hostname }));

  return { iconUrl, splashImageUrl: `${siteUrl}/splash.png`, embedImageUrl: `${siteUrl}/embed.png`, extraFiles };
}

/** The manifest as the file the CDN publisher uploads next to the site. */
export function manifestFile(manifest) {
  return {
    relativePath: FARCASTER_MANIFEST_PATH,
    content: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
    contentType: 'application/json',
  };
}
