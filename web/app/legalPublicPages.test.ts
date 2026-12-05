import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_ROOT = path.resolve(__dirname, '..');

function read(relativePath: string): string {
  return readFileSync(path.join(WEB_ROOT, relativePath), 'utf8');
}

describe('legal and public production pages', () => {
  it('keeps required legal pages on the shared public shell with metadata', () => {
    for (const route of ['terms', 'privacy', 'dpa', 'security']) {
      const source = read(`app/${route}/page.tsx`);
      expect(source).toContain('<MarketingLayout>');
      expect(source).toContain('buildMetadata({');
      expect(source).toContain('breadcrumbList([');
    }
  });

  it('publishes the founder-approved legal pack instead of interim or draft files', () => {
    for (const [route, file] of [
      ['terms', 'terms-of-service.md'],
      ['privacy', 'privacy-policy.md'],
      ['dpa', 'dpa.md'],
    ]) {
      const source = read(`app/${route}/page.tsx`);
      expect(source).toContain(`'${file}'`);
      expect(source).not.toContain('.draft.md');
      expect(source).not.toContain('.interim.md');
    }
  });

  it('does not label the published policies as counsel-review drafts', () => {
    const footer = read('components/layout/Footer.tsx');
    expect(footer).toContain('Operated by QuantumDesk LTD');
    expect(footer).not.toContain("t('legalDisclaimer')");

    for (const route of ['terms', 'privacy', 'dpa']) {
      const source = read(`app/${route}/page.tsx`);
      expect(source).not.toContain("t('description')");
      expect(source).not.toMatch(/draft under counsel review/i);
    }
  });

  it('keeps the published legal docs complete and connected to a working contact', () => {
    for (const doc of ['terms-of-service.md', 'privacy-policy.md', 'dpa.md']) {
      const source = read(`content/legal/${doc}`);
      expect(source).not.toMatch(/\[(LEGAL ENTITY|JURISDICTION|SERVICE NAME|DATE|ADDRESS|privacy@domain|URL)\]/);
      expect(source).not.toContain('DRAFT SKELETON');
      expect(source).not.toContain('legal counsel');
      expect(source).toContain('QuantumDesk LTD');
      expect(source).toContain('contact@codebase.design');
    }
  });

  it('does not carry a home, placeholder, or street-style address in legal content', () => {
    for (const doc of [
      'terms-of-service.md',
      'privacy-policy.md',
      'dpa.md',
      'terms-of-service.interim.md',
      'privacy-policy.interim.md',
      'terms-of-service.draft.md',
      'privacy-policy.draft.md',
    ]) {
      const source = read(`content/legal/${doc}`);
      expect(source).not.toMatch(/\[(?:name,\s*)?address\]/i);
      expect(source).not.toMatch(/^address:/im);
      expect(source).not.toMatch(/\b\d{1,6}\s+[A-Za-z][A-Za-z .'-]{1,40}\s(?:street|st\.?|road|rd\.?|avenue|ave\.?|boulevard|blvd\.?)\b/i);
      expect(source).not.toContain('hello@codebase.design');
    }
  });

  it('keeps security.txt and humans.txt live with production contacts', () => {
    const securityTxt = read('public/.well-known/security.txt');
    const humansTxt = read('public/humans.txt');

    expect(securityTxt).toContain('Contact: mailto:security@codebase.design');
    expect(securityTxt).toContain('Canonical: https://codebase.design/.well-known/security.txt');
    expect(securityTxt).toContain('Policy: https://codebase.design/security');
    expect(humansTxt).toContain('Codebase Design');
    expect(humansTxt).toContain('Contact: contact@codebase.design');
  });
});
