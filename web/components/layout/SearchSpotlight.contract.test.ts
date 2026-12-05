import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const componentPath = join(process.cwd(), 'components/layout/SearchSpotlight.tsx');
const layoutPath = join(process.cwd(), 'components/layout/MarketingLayout.tsx');
const headerPath = join(process.cwd(), 'components/layout/MarketingHeader.tsx');

describe('SearchSpotlight launch coverage', () => {
  it('indexes the public launch pages users expect to find', () => {
    const source = readFileSync(componentPath, 'utf8');

    [
      '/base-builder',
      '/downloads',
      '/pricing',
      '/skills',
      '/agents',
      '/ai-app-builder',
      '/ai-website-builder',
      '/changelog',
      '/security',
    ].forEach((href) => {
      expect(source).toContain(`href: '${href}'`);
    });
  });

  it('is mounted and discoverable on marketing pages', () => {
    const layoutSource = readFileSync(layoutPath, 'utf8');
    const headerSource = readFileSync(headerPath, 'utf8');

    expect(layoutSource).toContain("import { SearchSpotlight } from './SearchSpotlight';");
    expect(layoutSource).toContain('<SearchSpotlight />');
    expect(headerSource).toContain('aria-label="Search pages and actions"');
    expect(headerSource).toContain('spotlight.open()');
  });

  it('keeps shortcuts page-safe outside the workspace shell', () => {
    const source = readFileSync(componentPath, 'utf8');

    expect(source).toContain('onToggleSidebar?: () => void');
    expect(source).toContain('const key = e.key.toLowerCase();');
    // One workspace: there is no Easy/Advanced mode for Shift+M to toggle.
    expect(source).not.toContain('__toggle_mode__');
    expect(source).not.toContain('authSession ?');
  });
});
