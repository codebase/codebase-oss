import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_DIR = path.resolve(__dirname);
const PROJECT_DETAIL_DIR = path.join(APP_DIR, '(app)', '(shell)', 'gallery', '[projectId]');
const COMPONENT_PATH = path.join(APP_DIR, '..', 'components', 'gallery', 'GalleryDetailClient.tsx');
const LIB_PATH = path.join(APP_DIR, '..', 'lib', 'gallery.ts');

describe('gallery detail metadata wiring', () => {
  it('uses a server wrapper page that seeds a client detail shell', () => {
    const page = readFileSync(path.join(PROJECT_DETAIL_DIR, 'page.tsx'), 'utf8');

    expect(page).not.toMatch(/^'use client';/m);
    expect(page).toMatch(/fetchGalleryProjectMetadata/);
    expect(page).toMatch(/GalleryDetailClient/);
  });

  it('builds detail metadata and JSON-LD from the read-only gallery metadata helper', () => {
    const layout = readFileSync(path.join(PROJECT_DETAIL_DIR, 'layout.tsx'), 'utf8');

    expect(layout).toMatch(/fetchGalleryProjectMetadata/);
    expect(layout).toMatch(/describeGalleryProject/);
    expect(layout).toMatch(/project\?\.title/);
    expect(layout).toMatch(/datePublished:/);
    expect(layout).toMatch(/author: project\?\.userId/);
  });

  it('keeps the live client query for view counting while rendering published attribution', () => {
    const client = readFileSync(COMPONENT_PATH, 'utf8');

    expect(client).toMatch(/trpc\.gallery\.get\.useQuery/);
    expect(client).toMatch(/const project = liveProject \?\? initialProject/);
    expect(client).toMatch(/getGalleryPreviewUrl/);
    expect(client).toMatch(/project\.publishedAt/);
    expect(client).toMatch(/project\.userId/);
  });

  it('routes server-side gallery reads through the read-only metadata and preview aliases', () => {
    const helper = readFileSync(LIB_PATH, 'utf8');

    expect(helper).toMatch(/\/api\/gallery-meta\//);
    expect(helper).toMatch(/\/api\/gallery-preview\//);
  });
});
