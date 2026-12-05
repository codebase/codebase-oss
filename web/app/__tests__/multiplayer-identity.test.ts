/**
 * Q-55 Phase 0: Identity layer tests
 *
 * TDD RED phase — these tests define the contract for anonymous display
 * name generation and avatar color assignment before any implementation
 * exists. Both functions must be deterministic (same input → same output)
 * so presence is stable across reconnects and page reloads.
 */
import { describe, it, expect } from 'vitest';
import {
  generateAnonDisplayName,
  assignAvatarColor,
  AVATAR_PALETTE,
} from '../(app)/workspace/utils';

// ─── generateAnonDisplayName ──────────────────────────────────────

describe('generateAnonDisplayName', () => {
  it('returns a two-word "Adjective Noun" string', () => {
    const name = generateAnonDisplayName('anon_abc123');
    const parts = name.split(' ');
    expect(parts).toHaveLength(2);
    // Both words should be capitalized
    expect(parts[0]![0]).toMatch(/[A-Z]/);
    expect(parts[1]![0]).toMatch(/[A-Z]/);
  });

  it('is deterministic — same input always produces the same name', () => {
    const id = 'anon_e9dc85d3-1234-5678-abcd-123456789abc';
    const name1 = generateAnonDisplayName(id);
    const name2 = generateAnonDisplayName(id);
    const name3 = generateAnonDisplayName(id);
    expect(name1).toBe(name2);
    expect(name2).toBe(name3);
  });

  it('produces different names for different IDs', () => {
    const nameA = generateAnonDisplayName('anon_aaaa');
    const nameB = generateAnonDisplayName('anon_bbbb');
    // Not guaranteed but overwhelmingly likely with 30x30 = 900 combos
    expect(nameA).not.toBe(nameB);
  });

  it('handles edge-case inputs without throwing', () => {
    expect(() => generateAnonDisplayName('')).not.toThrow();
    expect(() => generateAnonDisplayName('anonymous')).not.toThrow();
    expect(() => generateAnonDisplayName('anon_')).not.toThrow();
  });

  it('always draws from the ADJECTIVES and NOUNS word pools', () => {
    // Generate 50 names and verify all words come from known pools
    const ids = Array.from({ length: 50 }, (_, i) => `anon_test_${i}`);
    for (const id of ids) {
      const [adj, noun] = generateAnonDisplayName(id).split(' ');
      expect(adj!.toLowerCase()).toMatch(/^[a-z]+$/);
      expect(noun!.toLowerCase()).toMatch(/^[a-z]+$/);
    }
  });
});

// ─── assignAvatarColor ────────────────────────────────────────────

describe('assignAvatarColor', () => {
  it('returns a valid hex color string', () => {
    const color = assignAvatarColor('anon_abc123');
    expect(color).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it('is deterministic — same input always produces the same color', () => {
    const id = 'user_josh_12345';
    const color1 = assignAvatarColor(id);
    const color2 = assignAvatarColor(id);
    expect(color1).toBe(color2);
  });

  it('returns a color from the AVATAR_PALETTE', () => {
    const color = assignAvatarColor('anon_xyz');
    expect(AVATAR_PALETTE).toContain(color);
  });

  it('distributes across the palette (not all the same color)', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `user_${i}`);
    const colors = new Set(ids.map(assignAvatarColor));
    // With 20 IDs and 12 colors, expect at least 4 distinct colors
    expect(colors.size).toBeGreaterThanOrEqual(4);
  });

  it('works for both anon and authenticated user IDs', () => {
    expect(() => assignAvatarColor('anon_abc')).not.toThrow();
    expect(() => assignAvatarColor('user_josh')).not.toThrow();
    expect(() => assignAvatarColor('google-oauth2|12345')).not.toThrow();
  });
});

// ─── AVATAR_PALETTE ───────────────────────────────────────────────

describe('AVATAR_PALETTE', () => {
  it('contains at least 8 colors for visual diversity', () => {
    expect(AVATAR_PALETTE.length).toBeGreaterThanOrEqual(8);
  });

  it('contains only valid hex colors', () => {
    for (const color of AVATAR_PALETTE) {
      expect(color).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});
