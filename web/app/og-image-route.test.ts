import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_DIR = path.resolve(__dirname);
const WEB_DIR = path.resolve(APP_DIR, '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_DIR, relativePath), 'utf8');
}

describe('dynamic OG image route', () => {
  it('ships an ImageResponse-backed route with static fallback redirect', () => {
    const route = read('app/api/og/route.tsx');
    const renderer = read('lib/seo/ogImage.tsx');

    expect(route).toMatch(/runtime = 'edge'/);
    expect(route).toMatch(/renderOpenGraphImage/);
    expect(route).toMatch(/NextResponse\.redirect/);
    expect(route).toMatch(/OG_IMAGE_DEFAULT/);
    expect(route).toMatch(/getBaseUrl/);
    expect(renderer).toMatch(/new ImageResponse/);
    expect(renderer).toMatch(/OG_IMAGE_WIDTH/);
    expect(renderer).toMatch(/OG_IMAGE_HEIGHT/);
  });
});
