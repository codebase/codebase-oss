import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relativePath: string) => readFileSync(path.join(__dirname, relativePath), 'utf8');

describe('workspace share surface', () => {
  const panel = read('components/ProjectSettingsPanel.tsx');

  it('offers only links other people can open', () => {
    // A workspace URL opens for its owner alone (share tokens grant nothing),
    // so it is not offered as a share link.
    expect(panel).not.toMatch(/\/workspace\/\$\{project\.uuid\}/);
    expect(panel).toContain('`${origin}/gallery/${encodeURIComponent(projectId)}`');
    expect(panel).toMatch(/publishStatus\?\.isPublished/);
  });

  it('points an unpublished project at publishing or deploying instead', () => {
    expect(panel).toContain('Only published or deployed apps can be shared.');
    expect(panel).toMatch(/onClick=\{\(\) => setActiveTab\('gallery'\)\}\s+data-testid="share-publish-to-gallery"/);
  });

  it('does not bring back a role-based invite flow', () => {
    const page = read('components/WorkspacePage.tsx');
    expect(page).not.toMatch(/ShareModal/);
    expect(panel).not.toMatch(/can send prompts/);
  });
});
