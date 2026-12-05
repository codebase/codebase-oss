import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DESKTOP_MACOS_ARM64_DOWNLOAD_URL,
  DESKTOP_MACOS_ARM64_SHA256,
  DOWNLOAD_CHECKSUMS_URL,
  LATEST_EXTENSION_DOWNLOAD_URL,
  LATEST_EXTENSION_SHA256,
} from './download-links';

const WEB_ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_ROOT = path.join(WEB_ROOT, 'public');

function publicPathToDisk(publicPath: string): string {
  return path.join(PUBLIC_ROOT, publicPath.replace(/^\/+/, ''));
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

describe('downloads page release verification', () => {
  it('keeps the shipped macOS artifact checksum visible and accurate', () => {
    const artifactPath = publicPathToDisk(DESKTOP_MACOS_ARM64_DOWNLOAD_URL);
    const checksumPath = publicPathToDisk(DOWNLOAD_CHECKSUMS_URL);
    const checksumManifest = readFileSync(checksumPath, 'utf8');

    expect(sha256File(artifactPath)).toBe(DESKTOP_MACOS_ARM64_SHA256);
    expect(checksumManifest).toContain(DESKTOP_MACOS_ARM64_SHA256);
    expect(checksumManifest).toContain(path.basename(DESKTOP_MACOS_ARM64_DOWNLOAD_URL));
  });

  it('ships the advertised browser extension from the first-party downloads path', () => {
    const artifactPath = publicPathToDisk(LATEST_EXTENSION_DOWNLOAD_URL);
    expect(sha256File(artifactPath)).toBe(LATEST_EXTENSION_SHA256);
  });
});
