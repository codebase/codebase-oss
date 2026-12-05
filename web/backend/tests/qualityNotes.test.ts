import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { buildQualityNotes, dismissQualityNotes, qualityNoteCodes, qualityNotesFixPrompt, QUALITY_NOTES_VERSION } from '../agent/build/qualityNotes.js';

describe('quality notes contract', () => {
  it('returns null when there is nothing to say', () => {
    expect(buildQualityNotes([])).toBeNull();
    expect(buildQualityNotes([{ code: 'browser-audit-infra-error', evidence: 'x' }])).toBeNull();
  });

  it('leads with success and caps primary notes at three high-confidence items', () => {
    const notes = buildQualityNotes([
      { code: 'browser-link-error', evidence: 'placeholder link "#" at /\nplaceholder link "#" at /about' },
      { code: 'browser-external-resource-error', evidence: '403 image https://cdn.example/hero.jpg' },
      { code: 'browser-contrast-error', evidence: 'span.muted contrast 3.1' },
      { code: 'browser-a11y-error', evidence: 'button has no accessible name' },
      { code: 'browser-seo-error', evidence: 'missing description' },
    ]);
    expect(notes).not.toBeNull();
    expect(notes!.version).toBe(QUALITY_NOTES_VERSION);
    expect(notes!.headline).toBe('Your app is ready');
    expect(notes!.primary).toHaveLength(3);
    expect(notes!.primary.every((n: any) => n.confidence === 'high')).toBe(true);
    // Overflowing high-confidence and all low-confidence notes land in more.
    expect(notes!.more.map((n: any) => n.code)).toEqual(
      expect.arrayContaining(['browser-a11y-error', 'browser-seo-error']),
    );
  });

  it('speaks product language, never gate jargon', () => {
    const notes = buildQualityNotes([
      { code: 'browser-link-error', evidence: 'one dead link' },
      { code: 'browser-layout-quality-error', evidence: 'desktop rhythm off' },
    ]);
    for (const note of [...notes!.primary, ...notes!.more]) {
      expect(note.title).not.toMatch(/browser-|gate|overflow signal|qa\b/i);
    }
    expect(notes!.primary[0].title).toContain("link doesn't lead anywhere");
  });

  it('counts evidence lines into the title', () => {
    const notes = buildQualityNotes([
      { code: 'browser-link-error', evidence: 'a\nb\nc' },
    ]);
    expect(notes!.primary[0].title).toContain('3 links');
  });

  it('keeps ids stable per note type for dismissal metrics', () => {
    const a = buildQualityNotes([{ code: 'browser-link-error', evidence: 'x' }]);
    const b = buildQualityNotes([{ code: 'browser-link-error', evidence: 'entirely different evidence' }]);
    expect(a!.primary[0].id).toBe(b!.primary[0].id);
    expect(a!.primary[0].id).toBe('note-link-error');
  });

  it('builds a bounded fix prompt from selected notes only', () => {
    const notes = buildQualityNotes([
      { code: 'browser-link-error', evidence: 'placeholder link "#" at /' },
      { code: 'browser-contrast-error', evidence: 'span.muted contrast 3.1' },
    ]);
    const prompt = qualityNotesFixPrompt(notes, ['note-link-error']);
    expect(prompt).toContain("link doesn't lead anywhere");
    expect(prompt).toContain('placeholder link "#" at /');
    expect(prompt).not.toContain('hard to read');
    expect(prompt).toContain('Do not change unrelated behavior');
  });

  it('resolves the selected note codes for telemetry and removes them on dismiss', () => {
    const notes = buildQualityNotes([
      { code: 'browser-link-error', evidence: 'placeholder link "#" at /' },
      { code: 'browser-contrast-error', evidence: 'span.muted contrast 3.1' },
    ]);
    expect(qualityNoteCodes(notes, ['note-link-error'])).toEqual(['browser-link-error']);
    expect(qualityNoteCodes(notes, null).sort()).toEqual(['browser-contrast-error', 'browser-link-error']);

    const session = { qualityNotes: notes };
    expect(dismissQualityNotes(session, ['note-link-error'])).toEqual(['browser-link-error']);
    expect(qualityNoteCodes(session.qualityNotes, null)).toEqual(['browser-contrast-error']);
    expect(dismissQualityNotes(session, null)).toEqual(['browser-contrast-error']);
    expect(session.qualityNotes).toBeNull();
    expect(dismissQualityNotes(session, null)).toEqual([]);
  });
});
