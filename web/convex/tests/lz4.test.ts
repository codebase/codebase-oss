import { describe, it, expect } from "vitest";
import { Lz4 } from "../lz4";

// NOTE: chef's upstream test uses @fast-check/vitest for property-based
// roundtrips. That package is not installed in web/ today, so this port
// replaces it with a deterministic set of fixtures plus a pseudo-random
// sweep. Same coverage in practice (tiny, empty, large, repetitive, random).
describe("lz4", () => {
  it("roundtrips a set of representative buffers", async () => {
    const lz4 = await Lz4.initialize();

    const fixtures: Uint8Array[] = [
      new Uint8Array(0),
      new Uint8Array([0]),
      new Uint8Array([1, 2, 3, 4, 5]),
      new TextEncoder().encode("the quick brown fox jumps over the lazy dog"),
      new TextEncoder().encode("a".repeat(1024)),
      new TextEncoder().encode(JSON.stringify({ foo: "bar", n: 42 })),
    ];

    for (const buf of fixtures) {
      const compressed = lz4.compress(buf);
      const decompressed = lz4.decompress(compressed);
      expect(decompressed.length).toBe(buf.length);
      for (let i = 0; i < buf.length; i++) {
        expect(decompressed[i]).toBe(buf[i]);
      }
    }
  });

  it("roundtrips randomised buffers", async () => {
    const lz4 = await Lz4.initialize();
    // Deterministic PRNG so failures are reproducible.
    let seed = 0xdead_beef;
    const rand = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 0xffff_ffff;
    };

    for (let trial = 0; trial < 20; trial++) {
      const len = Math.floor(rand() * 1024);
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i++) buf[i] = Math.floor(rand() * 256);
      const compressed = lz4.compress(buf);
      const decompressed = lz4.decompress(compressed);
      expect(decompressed.length).toBe(buf.length);
      expect(Array.from(decompressed)).toEqual(Array.from(buf));
    }
  });
});
