/**
 * The QR encoder has no decoder to test against in-repo, so these tests pin
 * the standard's own constants (format and version information tables), the
 * structural invariants a reader relies on (finder, timing, dark module,
 * capacity ladder) and one full matrix that was cross-checked module for
 * module against the `qrcode` package when the encoder was written.
 */
import { describe, expect, it } from 'vitest';
import { encodeQr, QR_MAX_VERSION, qrByteCapacity, qrFormatBits, qrSvg, qrVersionBits } from './qrSvg';

const PINNED = `
#######..#..#.#.#.#######
#.....#..##..#.##.#.....#
#.###.#.##.##.##..#.###.#
#.###.#.##...###..#.###.#
#.###.#.##......#.#.###.#
#.....#.#..#..##..#.....#
#######.#.#.#.#.#.#######
........##....#..........
#.#####..###.#.#..#####..
###..........#..##.....#.
.##########.#####.#..#.##
#..###.#.#.##..####.....#
#.#.#.#.##...###..###.###
####....#.#.#...#..#.#.#.
#..#.###.#...###.#.###.##
#.#.#...###.#.###..##...#
#..##.##..#.#########.#..
........#.....###...##...
#######...###.#.#.#.#.###
#.....#.####..#.#...##..#
#.###.#.#############.#..
#.###.#.#...#.#.###.#####
#.###.#.#....#..#....##.#
#.....#........##.####..#
#######.#....##..#.######`.trim().split('\n');

const rows = (modules: boolean[][]) => modules.map((row) => row.map((m) => (m ? '#' : '.')).join(''));
/** Module at (row, col); every index below is inside the matrix by construction. */
const at = (modules: boolean[][], row: number, col: number): boolean => modules[row]![col]!;

describe('qrSvg', () => {
  it('reproduces the standard format-information table for level M and the version table', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(qrFormatBits)).toEqual([0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0]);
    expect([7, 8, 9, 10].map(qrVersionBits)).toEqual([0x07c94, 0x085bc, 0x09a99, 0x0a4d3]);
  });

  it('encodes a published-site URL to the matrix cross-checked against qrcode', () => {
    const code = encodeQr('https://p1.codebase.guru');
    expect(code).toMatchObject({ version: 2, size: 25, mask: 2 });
    expect(rows(code.modules)).toEqual(PINNED);
  });

  it('picks the smallest version that fits and refuses payloads past version 10', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(qrByteCapacity)).toEqual([14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
    expect(encodeQr('x').version).toBe(1);
    expect(encodeQr('a'.repeat(14)).version).toBe(1);
    expect(encodeQr('a'.repeat(15)).version).toBe(2);
    expect(encodeQr('a'.repeat(213)).version).toBe(QR_MAX_VERSION);
    expect(() => encodeQr('a'.repeat(214))).toThrow(/too long/);
    // Multi-byte UTF-8 counts in bytes, not characters.
    expect(encodeQr('é'.repeat(7)).version).toBe(1);
    expect(encodeQr('é'.repeat(8)).version).toBe(2);
  });

  it('keeps the function patterns a reader locks onto, at every version', () => {
    for (let version = 1; version <= QR_MAX_VERSION; version += 1) {
      const code = encodeQr('https://x.codebase.guru/'.padEnd(qrByteCapacity(version), 'z').slice(0, qrByteCapacity(version)));
      expect(code.version).toBe(version);
      const size = version * 4 + 17;
      expect(code.size).toBe(size);
      const m = code.modules;
      // Three finders: 7x7 ring with a 3x3 core, light separator around each.
      const finders: Array<[number, number]> = [[0, 0], [0, size - 7], [size - 7, 0]];
      for (const [top, left] of finders) {
        for (let r = 0; r < 7; r += 1) {
          for (let c = 0; c < 7; c += 1) {
            const ring = r === 0 || r === 6 || c === 0 || c === 6;
            const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            expect(at(m, top + r, left + c)).toBe(ring || core);
          }
        }
      }
      expect(at(m, 7, 0)).toBe(false);
      expect(at(m, 0, 7)).toBe(false);
      expect(at(m, size - 8, 0)).toBe(false);
      // Timing patterns alternate between the finders; dark module at (4v+9, 8).
      for (let i = 8; i < size - 8; i += 1) {
        expect(at(m, 6, i)).toBe(i % 2 === 0);
        expect(at(m, i, 6)).toBe(i % 2 === 0);
      }
      expect(at(m, size - 8, 8)).toBe(true);
      // Both format copies carry the same 15 bits for the chosen mask.
      const bits = qrFormatBits(code.mask);
      for (let i = 0; i < 8; i += 1) expect(at(m, 8, size - 1 - i)).toBe(((bits >>> i) & 1) === 1);
      for (let i = 8; i < 15; i += 1) expect(at(m, size - 15 + i, 8)).toBe(((bits >>> i) & 1) === 1);
      if (version >= 7) {
        const vbits = qrVersionBits(version);
        for (let i = 0; i < 18; i += 1) {
          expect(at(m, Math.floor(i / 3), size - 11 + (i % 3))).toBe(((vbits >>> i) & 1) === 1);
        }
      }
    }
  });

  it('every mask yields a distinct, valid matrix and the auto choice is one of them', () => {
    const text = 'https://abcdef12-3456-7890-abcd-ef1234567890.codebase.guru';
    const variants = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) => rows(encodeQr(text, { mask }).modules).join(''));
    expect(new Set(variants).size).toBe(8);
    const auto = encodeQr(text);
    expect(variants[auto.mask]).toBe(rows(auto.modules).join(''));
  });

  it('renders a crisp standalone SVG with a quiet zone and an accessible title', () => {
    const svg = qrSvg('https://p1.codebase.guru', { margin: 3, title: 'Open <p1> & scan' });
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 31 31"')).toBe(true);
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('<title>Open &lt;p1&gt; &amp; scan</title>');
    expect(svg).toContain('aria-label="Open &lt;p1&gt; &amp; scan"');
    expect(svg).toContain('<rect width="31" height="31" fill="#ffffff"/>');
    // The top-left finder's first module sits at the margin offset.
    expect(svg).toContain('M3 3h1v1h-1z');
    expect((svg.match(/h1v1h-1z/g) || []).length).toBe(PINNED.join('').split('#').length - 1);
  });
});
