import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(__dirname, '..');

describe('gallery client contract', () => {
  it('lets the authenticated backend own the single fork-count increment', () => {
    const gallery = readFileSync(path.join(WEB_DIR, 'app/(app)/(shell)/gallery/page.tsx'), 'utf8');
    expect(gallery).toMatch(/trpc\.gallery\.fork\.useMutation\(\)/);
    expect(gallery).toMatch(/forkMutation\.mutateAsync\(\{ projectId \}\)/);
    expect(gallery).not.toContain('/api/gallery/fork');
    expect(gallery).not.toMatch(/incrementForkCount|useMutation\(api\.gallery/);
  });

  it('exposes gallery details as keyboard-accessible links', () => {
    const card = readFileSync(path.join(WEB_DIR, 'components/gallery/ProjectCard.tsx'), 'utf8');
    expect(card).toContain('<Link');
    expect(card).toContain('href={`/gallery/${id}`}');
    expect(card).not.toContain('onClick: (id: string)');
  });
});
