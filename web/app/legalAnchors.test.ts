import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { slugify } from '@/components/legal/LegalDocRenderer';

const WEB_DIR = path.resolve(__dirname, '..');

const LEGAL_DOCS: Record<string, string> = {
  '/privacy': 'content/legal/privacy-policy.md',
  '/terms': 'content/legal/terms-of-service.md',
  '/dpa': 'content/legal/dpa.md',
};

function headingIds(file: string): Set<string> {
  const markdown = readFileSync(path.join(WEB_DIR, file), 'utf8');
  return new Set(
    [...markdown.matchAll(/^#{1,3}\s+(.+)$/gm)].map((match) => slugify(match[1]!)),
  );
}

// Deep links into the legal pages must hit an id the renderer actually emits.
describe('legal deep links', () => {
  const sources = ['components/layout/Footer.tsx'];

  it.each(sources)('%s links only to real legal headings', (file) => {
    const source = readFileSync(path.join(WEB_DIR, file), 'utf8');
    const links = [...source.matchAll(/['"](\/(?:privacy|terms|dpa))#([^'"]+)['"]/g)];
    expect(links.length).toBeGreaterThan(0);
    for (const [, route, anchor] of links) {
      expect(headingIds(LEGAL_DOCS[route!]!), `${route}#${anchor}`).toContain(anchor);
    }
  });
});
