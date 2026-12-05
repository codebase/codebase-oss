import { readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const dir = new URL('../public/gallery/', import.meta.url).pathname;
const files = (await readdir(dir)).filter((f) => f.endsWith('.png'));

let beforeTotal = 0;
let afterTotal = 0;

for (const file of files) {
  const src = join(dir, file);
  const out = join(dir, file.replace(/\.png$/, '.webp'));
  const before = (await stat(src)).size;
  await sharp(src)
    .resize({ width: 640, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(out);
  const after = (await stat(out)).size;
  await unlink(src);
  beforeTotal += before;
  afterTotal += after;
  console.log(`${file.padEnd(16)} ${(before / 1024).toFixed(0)}KB → ${(after / 1024).toFixed(0)}KB webp`);
}

console.log(
  `\ntotal: ${(beforeTotal / 1024 / 1024).toFixed(2)}MB → ${(afterTotal / 1024 / 1024).toFixed(2)}MB (${(
    (1 - afterTotal / beforeTotal) *
    100
  ).toFixed(0)}% smaller)`
);
