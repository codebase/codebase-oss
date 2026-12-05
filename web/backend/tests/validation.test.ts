import { describe, it, expect } from 'vitest';
import { usageInput, upgradeInput } from '../trpc/schemas/credits.js';
import { saveSessionInput, deleteSessionInput } from '../trpc/schemas/sessions.js';
import { publishInput, listGalleryInput } from '../trpc/schemas/gallery.js';
import { submitScoreInput, gameIdInput } from '../trpc/schemas/arcade.js';

describe('credits schemas', () => {
  it('clamps usage limit to defaults', () => {
    const result = usageInput.parse({});
    expect(result.limit).toBe(50);
    expect(result.offset).toBe(0);
  });

  it('rejects usage limit over 200', () => {
    expect(() => usageInput.parse({ limit: 500 })).toThrow();
  });

  it('requires planId on upgrade', () => {
    expect(() => upgradeInput.parse({})).toThrow();
    expect(upgradeInput.parse({ planId: 'p' })).toEqual({ planId: 'p' });
  });
});

describe('sessions schemas', () => {
  it('rejects missing sessionId on save', () => {
    expect(() => saveSessionInput.parse({})).toThrow();
  });

  it('accepts valid save input with defaults', () => {
    const result = saveSessionInput.parse({ sessionId: 's' });
    expect(result.messages).toEqual([]);
  });

  it('validates message role enum', () => {
    expect(() =>
      saveSessionInput.parse({
        sessionId: 's',
        messages: [{ role: 'invalid', content: 'test' }],
      })
    ).toThrow();
  });

  it('accepts valid message roles', () => {
    const result = saveSessionInput.parse({
      sessionId: 's',
      messages: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'hi' },
        { role: 'system', content: 'sys' },
      ],
    });
    expect(result.messages).toHaveLength(3);
  });

  it('requires sessionId on delete', () => {
    expect(() => deleteSessionInput.parse({})).toThrow();
  });
});

describe('gallery schemas', () => {
  it('applies defaults on publish', () => {
    const result = publishInput.parse({ userId: 'u', projectId: 'p' });
    expect(result.title).toBe('Untitled');
    expect(result.description).toBe('');
    expect(result.tags).toEqual([]);
  });

  it('applies defaults on list', () => {
    const result = listGalleryInput.parse({});
    expect(result.page).toBe(1);
    expect(result.limit).toBe(12);
  });

  it('rejects page < 1', () => {
    expect(() => listGalleryInput.parse({ page: 0 })).toThrow();
  });

  it('rejects limit > 50', () => {
    expect(() => listGalleryInput.parse({ limit: 100 })).toThrow();
  });
});

describe('arcade schemas', () => {
  it('rejects invalid game ID chars', () => {
    expect(() => gameIdInput.parse({ gameId: 'INVALID!' })).toThrow();
  });

  it('accepts valid game ID', () => {
    const result = gameIdInput.parse({ gameId: 'space-invaders' });
    expect(result.gameId).toBe('space-invaders');
  });

  it('rejects initials not 3 uppercase', () => {
    expect(() =>
      submitScoreInput.parse({ gameId: 'test', initials: 'ab', score: 100, wave: 1 })
    ).toThrow();
  });

  it('rejects negative score', () => {
    expect(() =>
      submitScoreInput.parse({ gameId: 'test', initials: 'ABC', score: -1, wave: 1 })
    ).toThrow();
  });

  it('accepts valid score submission', () => {
    const result = submitScoreInput.parse({
      gameId: 'test',
      initials: 'ABC',
      score: 9999,
      wave: 5,
    });
    expect(result.score).toBe(9999);
  });
});
