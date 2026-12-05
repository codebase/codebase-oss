import { afterEach, describe, expect, it } from 'vitest';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import {
  formatMaterializedImageAssets,
  materializeImageAttachments,
  shouldMaterializeImageAttachments,
} from '../services/imageAttachmentMaterializer.js';

const roots: string[] = [];

async function projectRoot(framework = 'react-vite', previewCwd = '.') {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'codebase-image-assets-'));
  roots.push(root);
  await fsp.mkdir(path.join(root, '.codebase'), { recursive: true });
  await fsp.writeFile(path.join(root, '.codebase', 'scaffold-manifest.json'), JSON.stringify({
    scaffoldId: framework === 'vanilla-html-js' ? 'scaffold-vanilla' : 'scaffold-react',
    framework,
    previewCwd,
  }));
  if (previewCwd !== '.') await fsp.mkdir(path.join(root, previewCwd), { recursive: true });
  return root;
}

async function imageAttachment(name = 'hero source.png') {
  const buffer = await sharp({
    create: { width: 32, height: 24, channels: 4, background: '#ef6c35' },
  }).png().toBuffer();
  return {
    name,
    type: 'image',
    mimeType: 'image/png',
    base64: buffer.toString('base64'),
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fsp.rm(root, { recursive: true, force: true })));
});

describe('image attachment materialization', () => {
  it('requires explicit inclusion language and preserves reference-only attachments', () => {
    expect(shouldMaterializeImageAttachments('Use the attached image as the hero.')).toBe(true);
    expect(shouldMaterializeImageAttachments('Replace the banner with this uploaded photo.')).toBe(true);
    expect(shouldMaterializeImageAttachments('Use this image as a visual reference only.')).toBe(false);
    expect(shouldMaterializeImageAttachments('Use the attached screenshot as inspiration.')).toBe(false);
    expect(shouldMaterializeImageAttachments('Match the attached screenshot layout.')).toBe(false);
    expect(shouldMaterializeImageAttachments('Include the attached image and match its style.')).toBe(true);
    expect(shouldMaterializeImageAttachments('What do you see in this image?')).toBe(false);
  });

  it('writes one normalized public asset for framework scaffolds and reuses it idempotently', async () => {
    const root = await projectRoot();
    const attachment = await imageAttachment();
    const first = await materializeImageAttachments({ projectDir: root, attachments: [attachment] });
    const second = await materializeImageAttachments({ projectDir: root, attachments: [attachment] });

    expect(first).toEqual(second);
    expect(first[0]).toMatchObject({
      sourceName: 'hero source.png',
      browserPath: expect.stringMatching(/^\/codebase-uploads\/hero-source-[a-f0-9]{12}\.webp$/),
      projectPath: expect.stringMatching(/^public\/codebase-uploads\/hero-source-[a-f0-9]{12}\.webp$/),
    });
    const files = await fsp.readdir(path.join(root, 'public', 'codebase-uploads'));
    expect(files).toHaveLength(1);
    expect((await sharp(path.join(root, first[0].projectPath)).metadata()).format).toBe('webp');
  });

  it('uses the runtime cwd and static asset URL for vanilla and monorepo scaffolds', async () => {
    const vanillaRoot = await projectRoot('vanilla-html-js');
    const [vanilla] = await materializeImageAttachments({
      projectDir: vanillaRoot,
      attachments: [await imageAttachment('menu.jpg')],
    });
    expect(vanilla.projectPath).toMatch(/^assets\/codebase-uploads\/menu-[a-f0-9]{12}\.webp$/);
    expect(vanilla.browserPath).toMatch(/^\.\/assets\/codebase-uploads\/menu-[a-f0-9]{12}\.webp$/);

    const monorepoRoot = await projectRoot('nextjs-app-router-turborepo', 'apps/www');
    const [monorepo] = await materializeImageAttachments({
      projectDir: monorepoRoot,
      attachments: [await imageAttachment('brand.png')],
    });
    expect(monorepo.projectPath).toMatch(/^apps\/www\/public\/codebase-uploads\/brand-[a-f0-9]{12}\.webp$/);
    expect(monorepo.browserPath).toMatch(/^\/codebase-uploads\/brand-[a-f0-9]{12}\.webp$/);
  });

  it('fails closed on symlinked asset roots and invalid image payloads', async () => {
    const root = await projectRoot();
    const external = await fsp.mkdtemp(path.join(os.tmpdir(), 'codebase-image-external-'));
    roots.push(external);
    await fsp.symlink(external, path.join(root, 'public'));

    await expect(materializeImageAttachments({
      projectDir: root,
      attachments: [await imageAttachment()],
    })).rejects.toThrow(/unsafe project asset directory/i);
    expect(await fsp.readdir(external)).toEqual([]);

    await fsp.unlink(path.join(root, 'public'));
    await expect(materializeImageAttachments({
      projectDir: root,
      attachments: [{ name: 'fake.png', type: 'image', base64: Buffer.from('not an image').toString('base64') }],
    })).rejects.toThrow(/could not be decoded/i);
  });

  it('does not follow a same-name asset symlink during idempotent reuse', async () => {
    const root = await projectRoot();
    const attachment = await imageAttachment('hero.png');
    const [asset] = await materializeImageAttachments({ projectDir: root, attachments: [attachment] });
    const assetPath = path.join(root, asset.projectPath);
    const external = path.join(root, 'valuable.txt');
    await fsp.writeFile(external, 'keep me');
    await fsp.unlink(assetPath);
    await fsp.symlink(external, assetPath);

    await expect(materializeImageAttachments({
      projectDir: root,
      attachments: [attachment],
    })).rejects.toThrow();
    expect(await fsp.readFile(external, 'utf8')).toBe('keep me');
  });

  it('formats an exact no-hallucination agent contract', () => {
    const block = formatMaterializedImageAssets([{
      sourceName: 'hero.png',
      projectPath: 'public/codebase-uploads/hero-a1.webp',
      browserPath: '/codebase-uploads/hero-a1.webp',
    }]);
    expect(block).toContain('explicitly asked to include');
    expect(block).toContain('do not invent or download replacement filenames');
    expect(block).toContain('`public/codebase-uploads/hero-a1.webp`');
    expect(block).toContain('`/codebase-uploads/hero-a1.webp`');
  });

  it('is wired into the real websocket build path before follow-up routing', async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = await fsp.readFile(path.join(here, '..', 'ws', 'handler.js'), 'utf8');
    const materializeCall = source.indexOf('await materializeImageAttachments({');
    const followUpBranch = source.indexOf('// If the session already has a built project');

    expect(source).toContain('shouldMaterializeImageAttachments(originalUserPrompt)');
    expect(source).toContain("sendToSession(session, ws, 'attachment-assets-ready', { assets: materializedAssets })");
    expect(materializeCall).toBeGreaterThan(0);
    expect(followUpBranch).toBeGreaterThan(materializeCall);
  });
});
