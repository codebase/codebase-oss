import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';

/**
 * Read a rotating secret from the first dotenv file that defines it.
 * Missing files are expected during local development; other read failures
 * surface so production does not silently fall back to stale credentials.
 */
export function readRotatingSecret(key, files) {
  for (const file of files) {
    let contents;
    try {
      contents = readFileSync(file, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }

    const value = dotenv.parse(contents)[key]?.trim();
    if (value) return value;
  }

  return undefined;
}
