import { realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

function cleanRequestPath(requested) {
  try {
    return decodeURIComponent(requested).replace(/\?.*$/, '').replace(/^\/+/, '') || 'index.html';
  } catch {
    return null;
  }
}

async function safePath(root, requested) {
  const cleaned = cleanRequestPath(requested);
  if (!cleaned) return null;
  const target = resolve(root, cleaned);
  if (!target.startsWith(root + sep) && target !== root) return null;
  try {
    const real = await realpath(target);
    const realRoot = await realpath(root);
    return real.startsWith(realRoot + sep) || real === realRoot ? real : null;
  } catch {
    return null;
  }
}

export async function resolveStaticRequestPath(root, requested) {
  const direct = await safePath(root, requested);
  if (direct) return direct;

  const cleaned = cleanRequestPath(requested);
  if (!cleaned) return null;
  if (cleaned && extname(cleaned)) return null;

  return await safePath(root, join(cleaned, 'index.html'))
    || await safePath(root, 'index.html');
}
