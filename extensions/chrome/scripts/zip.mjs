#!/usr/bin/env node
// Pack dist/ into dist/codebase-chat-extension.zip without external deps.
// Uses a minimal stored (no compression) zip writer — Chrome accepts both
// stored and deflated entries on side-load and Web Store upload.

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, relative, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const distDir = resolve(root, 'dist');
const outZip = resolve(distDir, 'codebase-chat-extension.zip');

if (!existsSync(distDir)) {
  console.error('dist/ not found — run `npm run build` first.');
  process.exit(1);
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (full === outZip) continue;
    const s = statSync(full);
    if (s.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(distDir).sort();
const localHeaders = [];
const centralHeaders = [];
let offset = 0;

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0xf) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

const now = dosTime(new Date());

for (const file of files) {
  const rel = relative(distDir, file).split('\\').join('/');
  const data = readFileSync(file);
  const nameBuf = Buffer.from(rel, 'utf8');
  const crc = crc32(data);
  const size = data.length;

  const local = Buffer.alloc(30 + nameBuf.length + size);
  let p = 0;
  local.writeUInt32LE(0x04034b50, p); p += 4;
  local.writeUInt16LE(20, p); p += 2;            // version needed
  local.writeUInt16LE(0, p); p += 2;             // flags
  local.writeUInt16LE(0, p); p += 2;             // method 0 = stored
  local.writeUInt16LE(now.time, p); p += 2;
  local.writeUInt16LE(now.date, p); p += 2;
  local.writeUInt32LE(crc, p); p += 4;
  local.writeUInt32LE(size, p); p += 4;          // compressed size
  local.writeUInt32LE(size, p); p += 4;          // uncompressed size
  local.writeUInt16LE(nameBuf.length, p); p += 2;
  local.writeUInt16LE(0, p); p += 2;             // extra
  nameBuf.copy(local, p); p += nameBuf.length;
  data.copy(local, p);
  localHeaders.push(local);

  const central = Buffer.alloc(46 + nameBuf.length);
  p = 0;
  central.writeUInt32LE(0x02014b50, p); p += 4;
  central.writeUInt16LE(20, p); p += 2;          // version made by
  central.writeUInt16LE(20, p); p += 2;          // version needed
  central.writeUInt16LE(0, p); p += 2;
  central.writeUInt16LE(0, p); p += 2;
  central.writeUInt16LE(now.time, p); p += 2;
  central.writeUInt16LE(now.date, p); p += 2;
  central.writeUInt32LE(crc, p); p += 4;
  central.writeUInt32LE(size, p); p += 4;
  central.writeUInt32LE(size, p); p += 4;
  central.writeUInt16LE(nameBuf.length, p); p += 2;
  central.writeUInt16LE(0, p); p += 2;
  central.writeUInt16LE(0, p); p += 2;
  central.writeUInt16LE(0, p); p += 2;
  central.writeUInt16LE(0, p); p += 2;
  central.writeUInt32LE(0, p); p += 4;
  central.writeUInt32LE(offset, p); p += 4;
  nameBuf.copy(central, p);
  centralHeaders.push(central);

  offset += local.length;
}

const central = Buffer.concat(centralHeaders);
const eocd = Buffer.alloc(22);
let q = 0;
eocd.writeUInt32LE(0x06054b50, q); q += 4;
eocd.writeUInt16LE(0, q); q += 2;
eocd.writeUInt16LE(0, q); q += 2;
eocd.writeUInt16LE(centralHeaders.length, q); q += 2;
eocd.writeUInt16LE(centralHeaders.length, q); q += 2;
eocd.writeUInt32LE(central.length, q); q += 4;
eocd.writeUInt32LE(offset, q); q += 4;
eocd.writeUInt16LE(0, q);

writeFileSync(outZip, Buffer.concat([...localHeaders, central, eocd]));
console.log(`packed ${files.length} files → ${relative(root, outZip)} (${(offset + central.length + 22) / 1024 | 0} KB)`);
