import { describe, it, expect } from 'vitest';
import { searchEmptyMessage } from './AdminOps';

describe('searchEmptyMessage', () => {
  it('states a definite negative only when the whole table was read', () => {
    const msg = searchEmptyMessage({ noun: 'keys', term: 'acme', scanned: 42, bound: 2000 });
    expect(msg).toContain('All 42 rows were checked');
    expect(msg).not.toContain('read bound');
  });

  it('qualifies the negative when the read bound was hit', () => {
    // This is the case that used to render as a flat "no keys match" while a
    // matching row sat just outside the window.
    const msg = searchEmptyMessage({ noun: 'keys', term: 'acme', scanned: 2000, bound: 2000 });
    expect(msg).toContain('2,000 most recent rows');
    expect(msg).toContain('not the whole table');
    expect(msg).not.toContain('were checked');
  });

  it('echoes the term and noun so the message names what was searched', () => {
    const msg = searchEmptyMessage({ noun: 'sessions', term: 'timeout', scanned: 5, bound: 2000 });
    expect(msg).toContain('sessions');
    expect(msg).toContain('timeout');
  });
});
