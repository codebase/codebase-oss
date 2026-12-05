/**
 * The Farcaster domain manifest is generated at publish time for the
 * published hostname, within the spec's field limits, and carries the
 * owner's account association only when it was signed for that exact domain.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildFarcasterManifest,
  manifestFile,
  prepareMiniAppImages,
  primaryCategoryForRecipe,
  simpleString,
  usableAccountAssociation,
  validateAccountAssociation,
  // @ts-ignore — plain JS module
} from '../services/farcasterManifest.js';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const HOST = 'm2abc.codebase.guru';
const signed = (domain = HOST) => ({ header: b64({ fid: 42, type: 'custody', key: '0xabc' }), payload: b64({ domain }), signature: 'c2lnbmF0dXJl' });

describe('simpleString', () => {
  it('drops emoji and special characters, collapses repeats and clamps at a word boundary', () => {
    expect(simpleString('GM 🌅 frens!!! pay $5 / tip @me', 170)).toBe('GM frens! pay 5 tip me');
    const long = simpleString('word '.repeat(60), 30);
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long.endsWith('word')).toBe(true);
  });
});

describe('buildFarcasterManifest', () => {
  const manifest = buildFarcasterManifest({
    hostname: HOST,
    name: 'Tip Jar for my music — pay what you want and more words',
    description: 'A tip page for my music with a thank-you message #gm'.repeat(5),
    recipe: 'payments',
    iconUrl: `https://${HOST}/farcaster-icon.png`,
    splashImageUrl: `https://${HOST}/splash.png`,
    embedImageUrl: `https://${HOST}/embed.png`,
    ogImageUrl: 'https://cdn.example/og.png',
  });

  it('fills the spec fields from project metadata within their limits', () => {
    const app = manifest.miniapp;
    expect(app.version).toBe('1');
    expect(app.name.length).toBeLessThanOrEqual(32);
    expect(app.homeUrl).toBe(`https://${HOST}/`);
    expect(app.iconUrl).toBe(`https://${HOST}/farcaster-icon.png`);
    expect(app.subtitle).toBe('Pay on Base');
    expect(app.description.length).toBeLessThanOrEqual(170);
    expect(app.description).not.toMatch(/#/);
    expect(app.primaryCategory).toBe('finance');
    expect(app.tags).toEqual(['base', 'onchain', 'payments']);
    expect(app.requiredChains).toEqual(['eip155:8453']);
    expect(app.canonicalDomain).toBe(HOST);
    expect(app.heroImageUrl).toBe('https://cdn.example/og.png');
    expect(app.buttonTitle.length).toBeLessThanOrEqual(32);
    expect(app.ogTitle.length).toBeLessThanOrEqual(30);
    expect(app.ogDescription.length).toBeLessThanOrEqual(100);
    expect(manifest.frame).toEqual(manifest.miniapp);
    expect(manifest).not.toHaveProperty('accountAssociation');
  });

  it('maps every recipe to a spec category and falls back to utility', () => {
    expect(['payments', 'social', 'game', 'mint'].map(primaryCategoryForRecipe)).toEqual(['finance', 'social', 'games', 'art-creativity']);
    expect(primaryCategoryForRecipe(null)).toBe('utility');
  });

  it('includes a stored association only when its payload names this domain', () => {
    const association = signed();
    const withIt = buildFarcasterManifest({ hostname: HOST, name: 'A', iconUrl: 'https://x/i.png', accountAssociation: usableAccountAssociation(association, HOST) });
    expect(withIt.accountAssociation).toEqual(association);
    expect(usableAccountAssociation(signed('other.codebase.guru'), HOST)).toBeNull();
    expect(usableAccountAssociation(null, HOST)).toBeNull();
  });

  it('serialises to the well-known path as JSON', () => {
    const file = manifestFile(manifest);
    expect(file.relativePath).toBe('.well-known/farcaster.json');
    expect(file.contentType).toBe('application/json');
    expect(JSON.parse(file.content.toString()).miniapp.name).toBe(manifest.miniapp.name);
  });
});

describe('validateAccountAssociation', () => {
  it('accepts a JSON Farcaster Signature for the published domain', () => {
    expect(validateAccountAssociation(signed(), HOST)).toEqual({ ok: true, fid: 42, domain: HOST });
    expect(validateAccountAssociation(signed(HOST.toUpperCase()), HOST).ok).toBe(true);
  });

  it('rejects missing parts, non-base64url parts, a header without a fid and a foreign domain', () => {
    expect(validateAccountAssociation(null, HOST).ok).toBe(false);
    expect(validateAccountAssociation({ ...signed(), signature: '' }, HOST).error).toMatch(/signature/);
    expect(validateAccountAssociation({ ...signed(), payload: 'not base64url!' }, HOST).error).toMatch(/payload/);
    expect(validateAccountAssociation({ ...signed(), header: b64({ type: 'custody' }) }, HOST).error).toMatch(/fid/);
    expect(validateAccountAssociation({ ...signed(), payload: b64({ nope: 1 }) }, HOST).error).toMatch(/domain/);
    const foreign = validateAccountAssociation(signed('evil.example'), HOST);
    expect(foreign.ok).toBe(false);
    expect(foreign.error).toMatch(/evil\.example/);
    expect(foreign.error).toMatch(new RegExp(HOST));
  });
});

describe('prepareMiniAppImages', () => {
  const dirs: string[] = [];
  afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

  async function outDir() {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'miniapp-images-'));
    dirs.push(dir);
    return dir;
  }

  it('renders an opaque 1024² icon, a 200² splash and a 3:2 embed when the build ships none', async () => {
    const dir = await outDir();
    const result = await prepareMiniAppImages({ outDir: dir, hostname: HOST, name: 'Tip Jar' });
    expect(result.iconUrl).toBe(`https://${HOST}/farcaster-icon.png`);
    expect(result.extraFiles.map((f: { relativePath: string }) => f.relativePath)).toEqual(['farcaster-icon.png', 'splash.png', 'embed.png']);
    const { default: sharp } = await import('sharp');
    const sizes = await Promise.all(result.extraFiles.map(async (f: { content: Buffer }) => {
      const meta = await sharp(f.content).metadata();
      return [meta.width, meta.height, meta.hasAlpha, meta.format];
    }));
    expect(sizes).toEqual([[1024, 1024, false, 'png'], [200, 200, false, 'png'], [1200, 800, false, 'png']]);
  });

  it('uses a shipped 1024² icon as the icon and generates only what is missing', async () => {
    const dir = await outDir();
    const { default: sharp } = await import('sharp');
    await writeFile(path.join(dir, 'icon.png'), await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#123456' } }).png().toBuffer());
    await writeFile(path.join(dir, 'embed.png'), 'not checked');
    const result = await prepareMiniAppImages({ outDir: dir, hostname: HOST, name: 'Tip Jar' });
    expect(result.iconUrl).toBe(`https://${HOST}/icon.png`);
    expect(result.extraFiles.map((f: { relativePath: string }) => f.relativePath)).toEqual(['splash.png']);
  });

  it('flattens a shipped icon that has an alpha channel into a sibling file', async () => {
    const dir = await outDir();
    const { default: sharp } = await import('sharp');
    await writeFile(path.join(dir, 'icon.png'), await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer());
    const result = await prepareMiniAppImages({ outDir: dir, hostname: HOST, name: 'Tip Jar' });
    expect(result.iconUrl).toBe(`https://${HOST}/farcaster-icon.png`);
    const icon = result.extraFiles.find((f: { relativePath: string }) => f.relativePath === 'farcaster-icon.png');
    expect((await sharp(icon.content).metadata()).hasAlpha).toBe(false);
  });
});
