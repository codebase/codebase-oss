#!/usr/bin/env node

import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(webRoot, "public", "base-builder");

const iconOutput = path.join(outputDir, "farcaster-icon.png");
const screenshotOutput = path.join(outputDir, "farcaster-screenshot-1.jpg");

await mkdir(outputDir, { recursive: true });

await sharp(path.join(webRoot, "public", "icon-512.png"))
  .resize(1024, 1024, { kernel: sharp.kernel.lanczos3 })
  .flatten({ background: "#090b14" })
  .png({ compressionLevel: 9, effort: 10 })
  .toFile(iconOutput);

await access(screenshotOutput);

const [icon, screenshot] = await Promise.all([
  sharp(iconOutput).metadata(),
  sharp(screenshotOutput).metadata(),
]);

if (icon.width !== 1024 || icon.height !== 1024 || icon.hasAlpha) {
  throw new Error("Farcaster icon must be an opaque 1024x1024 PNG");
}
if (
  screenshot.format !== "jpeg" ||
  screenshot.width !== 1284 ||
  screenshot.height !== 2778 ||
  screenshot.hasAlpha
) {
  throw new Error("Farcaster screenshot must be an opaque 1284x2778 JPEG");
}

console.log("Generated the Base Builder Farcaster icon and verified submission assets.");
