import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const sendMock = vi.fn();
const getSignedUrlMock = vi.fn();

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: vi.fn(function S3Client() {
    return { send: sendMock };
  }),
  PutObjectCommand: class PutObjectCommand {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  GetObjectCommand: class GetObjectCommand {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  ListObjectsV2Command: class ListObjectsV2Command {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
  DeleteObjectsCommand: class DeleteObjectsCommand {
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
    }
  },
}));

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => getSignedUrlMock(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

async function makeProject() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cdn-publish-'));
  await mkdir(path.join(root, 'dist', 'assets'), { recursive: true });
  await writeFile(path.join(root, 'dist', 'index.html'), '<main>Hello</main>');
  await writeFile(path.join(root, 'dist', 'assets', 'app.123.js'), 'console.log("ok");');
  await writeFile(path.join(root, 'dist', '.env'), 'OPENAI_API_KEY=sk-proj-abc123def456ghi789jkl012mno345');
  return root;
}

async function loadService() {
  vi.resetModules();
  return import('../services/cdnPublishService.js');
}

describe('cdnPublishService', () => {
  let projectDir: string;

  beforeEach(async () => {
    process.env.CDN_S3_ENDPOINT = 'https://s3.test';
    process.env.CDN_S3_ACCESS_KEY = 'key';
    process.env.CDN_S3_SECRET_KEY = 'secret';
    process.env.CDN_S3_BUCKET = 'codebase-test';
    process.env.CDN_PUBLIC_URL = 'https://cdn.codebase.design';
    sendMock.mockReset();
    sendMock.mockResolvedValue({});
    getSignedUrlMock.mockReset();
    getSignedUrlMock.mockResolvedValue('https://signed.example/previews/project-1/build-1/index.html?sig=1');
    projectDir = await makeProject();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(projectDir, { recursive: true, force: true });
  });

  it('uploads platform-generated extra files with the site, replacing a build file at the same path', async () => {
    const { publishToCdn } = await loadService();
    await mkdir(path.join(projectDir, 'dist', '.well-known'), { recursive: true });
    await writeFile(path.join(projectDir, 'dist', '.well-known', 'farcaster.json'), '{"handWritten":true}');

    const result = await publishToCdn(projectDir, 'project-1', 'deploy-1', {
      extraFiles: [
        { relativePath: '.well-known/farcaster.json', content: Buffer.from('{"generated":true}'), contentType: 'application/json' },
        { relativePath: 'embed.png', content: Buffer.from('png'), contentType: 'image/png' },
      ],
    });

    expect(result.fileCount).toBe(4);
    const uploads = sendMock.mock.calls.map(([cmd]) => cmd.input).filter((upload) => upload.Key?.startsWith('sites/project-1/deploy-1/'));
    const manifestUploads = uploads.filter((upload) => upload.Key === 'sites/project-1/deploy-1/.well-known/farcaster.json');
    expect(manifestUploads).toHaveLength(1);
    expect(String(manifestUploads[0].Body)).toBe('{"generated":true}');
    expect(manifestUploads[0].ContentType).toBe('application/json');
    expect(uploads.find((upload) => upload.Key === 'sites/project-1/deploy-1/embed.png')).toMatchObject({
      ContentType: 'image/png',
      CacheControl: 'public, max-age=31536000, immutable',
    });
  });

  it('publishes exactly the staged root when told to, ignoring nested dist/ or build/ folders', async () => {
    const { publishToCdn } = await loadService();
    const staged = await mkdtemp(path.join(os.tmpdir(), 'cdn-exact-'));
    try {
      await mkdir(path.join(staged, 'build'), { recursive: true });
      await writeFile(path.join(staged, 'index.html'), '<main>Root</main>');
      await writeFile(path.join(staged, 'build', 'index.html'), '<main>A page called build</main>');

      const result = await publishToCdn(staged, 'project-1', 'deploy-exact', { exactRoot: true });

      expect(result.fileCount).toBe(2);
      const keys = sendMock.mock.calls.map(([cmd]) => cmd.input.Key).filter((key) => key && !key.endsWith('.cdn-manifest.json'));
      expect(keys.sort()).toEqual(['sites/project-1/deploy-exact/build/index.html', 'sites/project-1/deploy-exact/index.html']);

      await rm(path.join(staged, 'index.html'));
      await expect(publishToCdn(staged, 'project-1', 'deploy-none', { exactRoot: true })).rejects.toMatchObject({ code: 'NO_PUBLISHABLE_OUTPUT' });
    } finally {
      await rm(staged, { recursive: true, force: true });
    }
  });

  it('writes one generated file into a published site prefix without touching the rest', async () => {
    const { putPublishedSiteFile } = await loadService();
    const { key } = await putPublishedSiteFile({
      cdnPrefix: 'sites/project-1/deploy-1', relativePath: '.well-known/farcaster.json', content: Buffer.from('{}'), contentType: 'application/json',
    });
    expect(key).toBe('sites/project-1/deploy-1/.well-known/farcaster.json');
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0].input).toMatchObject({
      Bucket: 'codebase-test', Key: key, ContentType: 'application/json',
      Metadata: expect.objectContaining({ 'codebase-resource-space': 'sites', 'codebase-visibility': 'public' }),
    });
    await expect(putPublishedSiteFile({ cdnPrefix: 'previews/p/b', relativePath: 'x.json', content: Buffer.from('') })).rejects.toThrow(/sites/);
    await expect(putPublishedSiteFile({ cdnPrefix: 'sites/p/b', relativePath: '../x.json', content: Buffer.from('') })).rejects.toThrow(/Invalid/);
  });

  it('publishes immutable public deploy artifacts under sites/{projectId}/{deployId}', async () => {
    const { publishToCdn } = await loadService();
    await writeFile(path.join(projectDir, 'dist', 'assets', 'module.wasm'), 'wasm');
    await writeFile(path.join(projectDir, 'dist', 'assets', 'font.woff2'), 'font');
    await writeFile(path.join(projectDir, 'dist', 'assets', 'chunk.js.map'), '{}');
    await writeFile(path.join(projectDir, 'dist', 'assets', 'preview.avif'), 'image');
    await writeFile(path.join(projectDir, 'dist', 'assets', 'events.jsonl'), '{"ok":true}\n');

    const result = await publishToCdn(projectDir, 'project-1', 'deploy-1');

    expect(result).toEqual(expect.objectContaining({
      prefix: 'sites/project-1/deploy-1',
      publicUrl: 'https://cdn.codebase.design/sites/project-1/deploy-1/index.html',
      visibility: 'public',
      indexable: true,
      fileCount: 7,
    }));
    const uploads = sendMock.mock.calls.map(([cmd]) => cmd.input);
    expect(uploads.find((upload) => upload.Key === 'sites/project-1/deploy-1/.env')).toBeUndefined();
    const htmlUpload = uploads.find((upload) => upload.Key === 'sites/project-1/deploy-1/index.html') as any;
    expect(String(htmlUpload.Body)).toContain('data-codebase-analytics');
    expect(String(htmlUpload.Body)).toContain('/api/published-analytics/pageview');
    expect(uploads).toEqual(expect.arrayContaining([
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/index.html',
        CacheControl: 'public, max-age=60, stale-while-revalidate=300',
        Metadata: expect.objectContaining({
          'codebase-resource-space': 'sites',
          'codebase-visibility': 'public',
          'codebase-indexable': 'true',
          'codebase-response-header-x-content-type-options': 'nosniff',
          'codebase-response-header-cross-origin-resource-policy': 'cross-origin',
          'codebase-response-header-access-control-allow-origin': '*',
        }),
      }),
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/assets/app.123.js',
        ContentType: 'application/javascript',
        CacheControl: 'public, max-age=31536000, immutable',
      }),
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/assets/module.wasm',
        ContentType: 'application/wasm',
      }),
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/assets/font.woff2',
        ContentType: 'font/woff2',
      }),
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/assets/chunk.js.map',
        ContentType: 'application/json',
      }),
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/assets/preview.avif',
        ContentType: 'image/avif',
      }),
      expect.objectContaining({
        Key: 'sites/project-1/deploy-1/assets/events.jsonl',
        ContentType: 'application/x-ndjson',
      }),
    ]));
  });

  it('adds generated social metadata without replacing app-authored tags', async () => {
    const { publishToCdn } = await loadService();
    await writeFile(
      path.join(projectDir, 'dist', 'index.html'),
      '<html><head><meta property="og:title" content="My own title"></head><body>App</body></html>',
    );

    await publishToCdn(projectDir, 'project-1', 'deploy-social', {
      socialMetadata: {
        title: 'Generated title',
        description: 'A Base app',
        imageUrl: 'https://cdn.example/og.png',
        url: 'https://project-1.apps.example',
      },
    });

    const uploads = sendMock.mock.calls.map(([cmd]) => cmd.input);
    const htmlUpload = uploads.find((upload) => upload.Key === 'sites/project-1/deploy-social/index.html') as any;
    const html = String(htmlUpload.Body);
    expect(html).toContain('content="My own title"');
    expect(html).not.toContain('content="Generated title"');
    expect(html).toContain('<meta property="og:description" content="A Base app">');
    expect(html).toContain('<meta property="og:image" content="https://cdn.example/og.png">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('<link rel="canonical" href="https://project-1.apps.example">');
  });

  it('never publishes through a symlinked build root', async () => {
    const { publishToCdn } = await loadService();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'cdn-outside-'));
    try {
      await writeFile(path.join(outside, 'index.html'), '<main>host file</main>');
      await writeFile(path.join(outside, 'secret.txt'), 'host secret');
      await rm(path.join(projectDir, 'dist'), { recursive: true, force: true });
      await symlink(outside, path.join(projectDir, 'dist'));

      await expect(publishToCdn(projectDir, 'project-1', 'deploy-link')).rejects.toMatchObject({
        code: 'NO_PUBLISHABLE_OUTPUT',
      });
      expect(sendMock.mock.calls.map(([cmd]) => cmd.input.Key)).not.toEqual(
        expect.arrayContaining(['sites/project-1/deploy-link/secret.txt']),
      );
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('skips a build root whose index.html is a symlink', async () => {
    const { publishToCdn } = await loadService();
    const outside = await mkdtemp(path.join(os.tmpdir(), 'cdn-outside-'));
    try {
      await writeFile(path.join(outside, 'index.html'), '<main>host file</main>');
      await rm(path.join(projectDir, 'dist', 'index.html'));
      await symlink(path.join(outside, 'index.html'), path.join(projectDir, 'dist', 'index.html'));
      await expect(publishToCdn(projectDir, 'project-1', 'deploy-link2')).rejects.toMatchObject({
        code: 'NO_PUBLISHABLE_OUTPUT',
      });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('publishes Next static exports from out/ and rejects source-only projects', async () => {
    const { publishToCdn } = await loadService();
    await rm(path.join(projectDir, 'dist'), { recursive: true, force: true });
    await mkdir(path.join(projectDir, 'out', '_next'), { recursive: true });
    await writeFile(path.join(projectDir, 'out', 'index.html'), '<main>Exported</main>');
    await writeFile(path.join(projectDir, 'out', '_next', 'app.js'), 'console.log("exported");');

    const result = await publishToCdn(projectDir, 'project-1', 'deploy-out');
    expect(result.fileCount).toBe(2);
    expect(sendMock.mock.calls.map(([cmd]) => cmd.input.Key)).toEqual(expect.arrayContaining([
      'sites/project-1/deploy-out/index.html',
      'sites/project-1/deploy-out/_next/app.js',
    ]));

    await rm(path.join(projectDir, 'out'), { recursive: true, force: true });
    await writeFile(path.join(projectDir, 'package.json'), '{"scripts":{"build":"next build"}}');
    await expect(publishToCdn(projectDir, 'project-1', 'deploy-bad')).rejects.toMatchObject({
      code: 'NO_PUBLISHABLE_OUTPUT',
    });
  });

  it('ships browser source for no-build static sites without publishing private project files', async () => {
    const { publishToCdn } = await loadService();
    await rm(path.join(projectDir, 'dist'), { recursive: true, force: true });
    await mkdir(path.join(projectDir, 'src', 'pages'), { recursive: true });
    await mkdir(path.join(projectDir, 'src', '.codebase'), { recursive: true });
    await writeFile(path.join(projectDir, 'index.html'), '<main id="app"></main><script type="module" src="src/main.js"></script>');
    await writeFile(path.join(projectDir, 'src', 'main.js'), 'import { render } from "./pages/home.js"; render();');
    await writeFile(path.join(projectDir, 'src', 'pages', 'home.js'), 'export function render() { document.querySelector("#app").textContent = "Fieldnote"; }');
    await writeFile(path.join(projectDir, 'src', '.env.local'), 'DO_NOT_PUBLISH=private');
    await writeFile(path.join(projectDir, 'src', '.codebase', 'metadata.json'), '{}');
    await writeFile(path.join(projectDir, 'CONVERSATION.md'), 'private conversation');
    await writeFile(path.join(projectDir, 'plan.md'), 'private plan');
    await symlink(path.join(projectDir, 'CONVERSATION.md'), path.join(projectDir, 'src', 'linked.js'));

    await publishToCdn(projectDir, 'project-1', 'static-runtime');
    const keys = sendMock.mock.calls.map(([cmd]) => cmd.input.Key);
    expect(keys).toEqual(expect.arrayContaining([
      'sites/project-1/static-runtime/src/main.js',
      'sites/project-1/static-runtime/src/pages/home.js',
    ]));
    expect(keys.some(key => /CONVERSATION|plan\.md|\.env|metadata|linked/.test(key))).toBe(false);
  });

  it('does not ship project source alongside a compiled artifact', async () => {
    const { publishToCdn } = await loadService();
    await mkdir(path.join(projectDir, 'src'), { recursive: true });
    await writeFile(path.join(projectDir, 'src', 'private.js'), 'const internal = true;');
    await publishToCdn(projectDir, 'project-1', 'compiled');
    expect(sendMock.mock.calls.some(([cmd]) => cmd.input.Key.includes('/src/'))).toBe(false);
  });

  it('secret-scans static browser modules before uploading anything', async () => {
    const { publishToCdn } = await loadService();
    await rm(path.join(projectDir, 'dist'), { recursive: true, force: true });
    await mkdir(path.join(projectDir, 'src'), { recursive: true });
    await writeFile(path.join(projectDir, 'index.html'), '<script type="module" src="src/main.js"></script>');
    await writeFile(path.join(projectDir, 'src', 'main.js'), 'const key = "sk-proj-abc123def456ghi789jkl012mno345";');
    await expect(publishToCdn(projectDir, 'project-1', 'unsafe-static')).rejects.toThrow();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('reads published site objects but refuses private resource spaces', async () => {
    sendMock.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => new Uint8Array(Buffer.from('<main>Live</main>')) },
      ContentType: 'text/html',
      CacheControl: 'public, max-age=60',
      ETag: '"etag-1"',
      LastModified: new Date('2026-07-15T12:00:00.000Z'),
    });
    const { readPublishedSiteObject } = await loadService();

    const object = await readPublishedSiteObject('sites/project-1/deploy-1/index.html');
    expect(object.body.toString()).toBe('<main>Live</main>');
    expect(object).toEqual(expect.objectContaining({
      contentType: 'text/html',
      cacheControl: 'public, max-age=60',
      etag: '"etag-1"',
    }));
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({
        Bucket: 'codebase-test',
        Key: 'sites/project-1/deploy-1/index.html',
      }),
    }));

    await expect(readPublishedSiteObject('previews/project-1/build-1/index.html'))
      .rejects.toThrow(/restricted to the sites resource space/);
  });

  it('publishes private no-index previews under previews/{projectId}/{buildId}', async () => {
    const { publishPreviewToCdn } = await loadService();

    const result = await publishPreviewToCdn(projectDir, 'project-1', 'build-1');

    expect(result).toEqual(expect.objectContaining({
      prefix: 'previews/project-1/build-1',
      publicUrl: null,
      visibility: 'private',
      indexable: false,
      retentionDays: 14,
      fileCount: 2,
    }));
    const uploads = sendMock.mock.calls.map(([cmd]) => cmd.input);
    expect(uploads).toEqual(expect.arrayContaining([
      expect.objectContaining({
        Key: 'previews/project-1/build-1/index.html',
        CacheControl: 'private, max-age=300, no-cache',
        Metadata: expect.objectContaining({
          'codebase-resource-space': 'previews',
          'codebase-visibility': 'private',
          'codebase-auth': 'signed-url',
          'codebase-indexable': 'false',
          'x-robots-tag': 'noindex, nofollow, noarchive',
          'codebase-response-header-x-content-type-options': 'nosniff',
          'codebase-response-header-cross-origin-resource-policy': 'same-origin',
          'codebase-response-header-x-robots-tag': 'noindex, nofollow, noarchive',
        }),
      }),
    ]));
  });

  it('publishes validated user media under media/{userId}/ with private metadata', async () => {
    const { publishMediaToCdn } = await loadService();
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d,
    ]);

    const result = await publishMediaToCdn({
      userId: 'user/with space',
      body: png,
      filename: '../../avatar.png',
      contentType: 'image/png',
      category: 'avatars',
    });

    expect(result).toEqual(expect.objectContaining({
      resourceSpace: 'media',
      visibility: 'private',
      auth: 'owner',
      indexable: false,
      contentType: 'image/png',
      size: png.length,
    }));
    expect(result.key).toMatch(/^media\/user-with-space\/avatars\/\d+-[a-f0-9-]+-avatar\.png$/);
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({
        Key: result.key,
        ContentType: 'image/png',
        CacheControl: 'private, max-age=300, no-cache',
        Metadata: expect.objectContaining({
          'codebase-resource-space': 'media',
          'codebase-visibility': 'private',
          'codebase-auth': 'owner',
          'codebase-indexable': 'false',
          'codebase-owner-user-id': 'user-with-space',
          'codebase-original-filename': 'avatar.png',
          'codebase-media-scan': 'mime-sniffed',
          'codebase-response-header-x-content-type-options': 'nosniff',
          'codebase-response-header-cross-origin-resource-policy': 'same-origin',
          'codebase-response-header-x-robots-tag': 'noindex, nofollow, noarchive',
        }),
      }),
    }));
  });

  it('rejects media uploads when declared MIME disagrees with the bytes', async () => {
    const { publishMediaToCdn } = await loadService();

    await expect(publishMediaToCdn({
      userId: 'user-1',
      body: Buffer.from('not a png'),
      filename: 'avatar.png',
      contentType: 'image/png',
    })).rejects.toThrow(/content type mismatch/);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('publishes generated OG cards under og/{projectId}/ with deploy-version cache keys', async () => {
    const { publishOgImageToCdn } = await loadService();

    const result = await publishOgImageToCdn({
      projectId: 'project/one',
      title: 'Launch Project',
      description: 'Fresh publish preview',
      versionId: 'deploy:1',
    });

    expect(result).toEqual(expect.objectContaining({
      key: 'og/project-one/card-deploy-1.png',
      resourceSpace: 'og',
      visibility: 'public',
      auth: 'public-read',
      indexable: true,
      contentType: 'image/png',
      publicUrl: 'https://cdn.codebase.design/og/project-one/card-deploy-1.png',
    }));
    expect(result.size).toBeGreaterThan(100);
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({
        Key: 'og/project-one/card-deploy-1.png',
        ContentType: 'image/png',
        CacheControl: 'public, max-age=31536000, immutable',
        Metadata: expect.objectContaining({
          'codebase-resource-space': 'og',
          'codebase-visibility': 'public',
          'codebase-auth': 'public-read',
          'codebase-og-project-id': 'project-one',
          'codebase-og-version-id': 'deploy-1',
          'codebase-response-header-cross-origin-resource-policy': 'cross-origin',
          'codebase-response-header-access-control-allow-origin': '*',
        }),
      }),
    }));
  });

  it('blocks CDN publish when generated artifacts contain hardcoded secrets', async () => {
    await writeFile(
      path.join(projectDir, 'dist', 'assets', 'leaky.js'),
      'export const key = "AKIAIOSFODNN7EXAMPLE";',
    );
    const { publishToCdn } = await loadService();

    await expect(publishToCdn(projectDir, 'project-1', 'deploy-secret'))
      .rejects.toMatchObject({
        code: 'cdn_secret_findings',
        findings: [expect.objectContaining({
          rule: 'hardcoded-secret:aws_access_key',
          file: 'assets/leaky.js',
        })],
      });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('defines the launch CDN resource-space contract', async () => {
    const { CDN_RESOURCE_SPACES, buildCdnPrefix } = await loadService();

    expect(Object.keys(CDN_RESOURCE_SPACES)).toEqual([
      'assets',
      'sites',
      'previews',
      'media',
      'og',
      'downloads',
      'registry',
      'logs',
      'backups',
      'exports',
    ]);
    expect(buildCdnPrefix('previews', 'project/with space', 'build:1')).toBe('previews/project-with-space/build-1');
    expect(CDN_RESOURCE_SPACES.assets).toEqual(expect.objectContaining({
      visibility: 'public',
      auth: 'public-read',
      owner: 'web-platform',
    }));
    expect(CDN_RESOURCE_SPACES.sites).toEqual(expect.objectContaining({
      visibility: 'public',
      auth: 'public-read',
      unreferencedRetentionDays: 30,
    }));
    expect(CDN_RESOURCE_SPACES.previews).toEqual(expect.objectContaining({ visibility: 'private', auth: 'signed-url', indexable: false }));
    expect(CDN_RESOURCE_SPACES.downloads).toEqual(expect.objectContaining({ visibility: 'public', auth: 'public-read-or-signed-url', owner: 'release-platform' }));
    expect(CDN_RESOURCE_SPACES.registry).toEqual(expect.objectContaining({ visibility: 'private', auth: 'ops', retentionDays: 180 }));
    expect(CDN_RESOURCE_SPACES.logs).toEqual(expect.objectContaining({ visibility: 'private', auth: 'ops', retentionDays: 30 }));
    expect(CDN_RESOURCE_SPACES.backups).toEqual(expect.objectContaining({ visibility: 'private', auth: 'ops', retentionDays: 30 }));
    expect(CDN_RESOURCE_SPACES.exports).toEqual(expect.objectContaining({ visibility: 'private', auth: 'signed-url', retentionDays: 7 }));
  });

  it('plans retention deletes for previews, unreferenced deploys, OG images, logs, and exports', async () => {
    const { planCdnRetentionDeletes } = await loadService();
    const now = new Date('2026-06-07T12:00:00.000Z');

    const plan = planCdnRetentionDeletes({
      now,
      referencedPrefixes: ['sites/project-1/deploy-live'],
      objects: [
        { Key: 'previews/project-1/build-old/index.html', LastModified: new Date('2026-05-01T12:00:00.000Z') },
        { Key: 'previews/project-1/build-fresh/index.html', LastModified: new Date('2026-06-06T12:00:00.000Z') },
        { Key: 'sites/project-1/deploy-old/index.html', LastModified: new Date('2026-04-01T12:00:00.000Z') },
        { Key: 'sites/project-1/deploy-live/index.html', LastModified: new Date('2026-04-01T12:00:00.000Z') },
        { Key: 'og/project-1/card.png', LastModified: new Date('2025-01-01T12:00:00.000Z') },
        { Key: 'downloads/desktop/old.dmg', LastModified: new Date('2024-01-01T12:00:00.000Z') },
        { Key: 'registry/scaffolds/old.tgz', LastModified: new Date('2025-01-01T12:00:00.000Z') },
        { Key: 'logs/builds/old.jsonl', LastModified: new Date('2026-04-01T12:00:00.000Z') },
        { Key: 'backups/restore-drills/old.json', LastModified: new Date('2026-04-01T12:00:00.000Z') },
        { Key: 'exports/user/export.zip', LastModified: new Date('2026-05-20T12:00:00.000Z') },
      ],
    });

    expect(plan.keys).toEqual([
      'previews/project-1/build-old/index.html',
      'sites/project-1/deploy-old/index.html',
      'og/project-1/card.png',
      'downloads/desktop/old.dmg',
      'registry/scaffolds/old.tgz',
      'logs/builds/old.jsonl',
      'backups/restore-drills/old.json',
      'exports/user/export.zip',
    ]);
    expect(plan.summary).toEqual({
      previews: 1,
      sites: 1,
      og: 1,
      downloads: 1,
      registry: 1,
      logs: 1,
      backups: 1,
      exports: 1,
    });
    expect(plan.retained).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'previews/project-1/build-fresh/index.html', reason: 'within-retention-window' }),
      expect.objectContaining({ key: 'sites/project-1/deploy-live/index.html', reason: 'referenced-deploy' }),
    ]));
  });

  it('dry-runs CDN retention pruning without deleting objects', async () => {
    const { pruneCdnRetention } = await loadService();
    sendMock.mockImplementation(async (cmd) => {
      const input = cmd.input as { Prefix?: string };
      if (input.Prefix === 'previews/') {
        return {
          Contents: [
            { Key: 'previews/project-1/build-old/index.html', LastModified: new Date('2026-05-01T12:00:00.000Z') },
          ],
        };
      }
      if (input.Prefix === 'sites/') {
        return {
          Contents: [
            { Key: 'sites/project-1/deploy-live/index.html', LastModified: new Date('2026-04-01T12:00:00.000Z') },
          ],
        };
      }
      return { Contents: [] };
    });

    const plan = await pruneCdnRetention({
      now: new Date('2026-06-07T12:00:00.000Z'),
      referencedPrefixes: ['sites/project-1/deploy-live'],
      dryRun: true,
    });

    expect(plan.keys).toEqual(['previews/project-1/build-old/index.html']);
    expect(plan.deletedCount).toBe(0);
    expect(sendMock).toHaveBeenCalledTimes(10);
    expect(sendMock.mock.calls.some(([cmd]) => 'Delete' in cmd.input)).toBe(false);
  });

  it('prunes only this project\'s old deploy prefixes outside the kept set', async () => {
    const { pruneProjectSiteDeploys } = await loadService();
    const old = new Date('2026-06-01T00:00:00.000Z');
    const fresh = new Date('2026-06-07T11:30:00.000Z');
    sendMock.mockImplementation(async (cmd) => {
      const input = cmd.input as { Prefix?: string };
      if (input.Prefix === 'sites/project-1/') {
        return {
          Contents: [
            { Key: 'sites/project-1/live/index.html', LastModified: old },
            { Key: 'sites/project-1/recent/index.html', LastModified: old },
            { Key: 'sites/project-1/stale/index.html', LastModified: old },
            { Key: 'sites/project-1/stale/assets/a.js', LastModified: old },
            { Key: 'sites/project-1/uploading/index.html', LastModified: fresh },
          ],
        };
      }
      return {};
    });

    const result = await pruneProjectSiteDeploys({
      projectId: 'project-1',
      keepPrefixes: ['sites/project-1/live', 'sites/project-1/recent'],
      now: new Date('2026-06-07T12:00:00.000Z'),
    });

    expect(result).toEqual({ deletedPrefixes: ['sites/project-1/stale'], deletedCount: 2 });
    const listCalls = sendMock.mock.calls.filter(([cmd]) => 'Prefix' in cmd.input);
    expect(listCalls.map(([cmd]) => cmd.input.Prefix)).toEqual(['sites/project-1/']);
    const deleted = sendMock.mock.calls.filter(([cmd]) => 'Delete' in cmd.input)
      .flatMap(([cmd]) => cmd.input.Delete.Objects.map((o: { Key: string }) => o.Key));
    expect(deleted).toEqual(['sites/project-1/stale/index.html', 'sites/project-1/stale/assets/a.js']);
  });

  it('refuses to prune without a live prefix to keep', async () => {
    const { pruneProjectSiteDeploys } = await loadService();
    await expect(pruneProjectSiteDeploys({ projectId: 'project-1', keepPrefixes: [] })).rejects.toThrow(/keep/);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('reports whether a deploy artifact still exists', async () => {
    const { publishedArtifactExists } = await loadService();
    sendMock.mockResolvedValueOnce({ KeyCount: 1, Contents: [{ Key: 'sites/project-1/d1/index.html' }] });
    await expect(publishedArtifactExists('sites/project-1/d1')).resolves.toBe(true);
    expect(sendMock.mock.calls[0][0].input).toMatchObject({ Prefix: 'sites/project-1/d1/index.html', MaxKeys: 1 });

    sendMock.mockResolvedValueOnce({ KeyCount: 0 });
    await expect(publishedArtifactExists('sites/project-1/gone')).resolves.toBe(false);
    await expect(publishedArtifactExists('previews/project-1/b1')).rejects.toThrow(/sites/);
  });

  it('creates bounded signed URLs for private resource spaces only', async () => {
    const { createSignedCdnUrl } = await loadService();

    const result = await createSignedCdnUrl('/previews/project-1/build-1/index.html', {
      expiresIn: 3600,
      allowedSpaces: ['previews'],
    });

    expect(result).toEqual({
      url: 'https://signed.example/previews/project-1/build-1/index.html?sig=1',
      key: 'previews/project-1/build-1/index.html',
      expiresIn: 900,
      resourceSpace: 'previews',
      visibility: 'private',
    });
    const [, command, options] = getSignedUrlMock.mock.calls[0];
    expect(command.input).toEqual({
      Bucket: 'codebase-test',
      Key: 'previews/project-1/build-1/index.html',
    });
    expect(options).toEqual({ expiresIn: 900 });

    await expect(createSignedCdnUrl('sites/project-1/deploy-1/index.html'))
      .rejects.toThrow(/Refusing to sign public CDN resource space/);
    await expect(createSignedCdnUrl('previews/project-1/../secret.txt'))
      .rejects.toThrow(/path traversal/);
  });
});
