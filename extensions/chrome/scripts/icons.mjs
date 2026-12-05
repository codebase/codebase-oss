#!/usr/bin/env node
// Procedural icon generator. Emits 16/32/48/128 PNGs into public/icons/
// without any native dependencies. The mark is the same 9-pixel "C" shipped
// at web/public/favicon.svg and web/components/layout/Footer.tsx — drawn in
// white on a near-black rounded square so the Chrome action icon stays
// legible against every browser theme.

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const SIZES = [16, 32, 48, 128];

// Mark coordinates inside an 18x18 grid (matches favicon.svg).
const MARK_GRID = 18;
const MARK_PIXELS = [
  [9, 6], [10, 6], [11, 6],
  [8, 7],
  [8, 8],
  [8, 9],
  [9, 10], [10, 10], [11, 10],
];
const BG = [0, 0, 0];          // brand black
const FG = [255, 255, 255];    // brand white
const RADIUS_RATIO = 0.18;     // matches the marketing card radius feel

function distanceToRoundedRect(x, y, size, radius) {
  const cx = Math.abs(x - size / 2 + 0.5);
  const cy = Math.abs(y - size / 2 + 0.5);
  const dx = Math.max(cx - (size / 2 - radius), 0);
  const dy = Math.max(cy - (size / 2 - radius), 0);
  const inside = cx <= size / 2 - radius || cy <= size / 2 - radius;
  const d = Math.sqrt(dx * dx + dy * dy) - radius;
  return inside ? Math.min(d, 0) : d;
}

function aaCoverage(d) {
  if (d <= -0.5) return 1;
  if (d >= 0.5) return 0;
  return 0.5 - d;
}

function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const radius = Math.max(2, Math.round(size * RADIUS_RATIO));
  const cellSize = size / MARK_GRID;

  // Pre-compute the mark cells in pixel coordinates so we can test each
  // output pixel against them.
  const cellRects = MARK_PIXELS.map(([gx, gy]) => ({
    x0: gx * cellSize,
    y0: gy * cellSize,
    x1: (gx + 1) * cellSize,
    y1: (gy + 1) * cellSize,
  }));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const d = distanceToRoundedRect(x, y, size, radius);
      const bgA = aaCoverage(d);
      if (bgA <= 0) {
        buf[idx + 3] = 0;
        continue;
      }

      let pix = BG;
      // Test if this pixel falls inside any mark cell.
      let onMark = false;
      const px = x + 0.5;
      const py = y + 0.5;
      for (const c of cellRects) {
        if (px >= c.x0 && px < c.x1 && py >= c.y0 && py < c.y1) {
          onMark = true;
          break;
        }
      }
      if (onMark) pix = FG;

      buf[idx] = pix[0];
      buf[idx + 1] = pix[1];
      buf[idx + 2] = pix[2];
      buf[idx + 3] = Math.round(bgA * 255);
    }
  }
  return buf;
}

// Minimal PNG writer (color type 6 = RGBA, bit depth 8, no filtering).
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const rowSize = width * 4;
  const filtered = Buffer.alloc((rowSize + 1) * height);
  for (let y = 0; y < height; y++) {
    filtered[y * (rowSize + 1)] = 0;
    rgba.copy(filtered, y * (rowSize + 1) + 1, y * rowSize, (y + 1) * rowSize);
  }
  const idat = deflateSync(filtered);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

for (const size of SIZES) {
  const rgba = drawIcon(size);
  const png = encodePng(size, size, rgba);
  const path = resolve(outDir, `icon-${size}.png`);
  writeFileSync(path, png);
  console.log(`icon → public/icons/icon-${size}.png (${png.length} B)`);
}
