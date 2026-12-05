import { describe, it, expect } from "vitest";
import path from "node:path";
import sharp from "sharp";

describe("Base Builder Farcaster assets", () => {
  it("ships an opaque 1024x1024 PNG icon", async () => {
    const icon = await sharp(
      path.resolve(process.cwd(), "public/base-builder/farcaster-icon.png"),
    ).metadata();

    expect(icon).toMatchObject({
      format: "png",
      width: 1024,
      height: 1024,
      hasAlpha: false,
    });
  });

  it("ships an opaque 1284x2778 portrait JPEG", async () => {
    const screenshot = await sharp(
      path.resolve(process.cwd(), "public/base-builder/farcaster-screenshot-1.jpg"),
    ).metadata();

    expect(screenshot).toMatchObject({
      format: "jpeg",
      width: 1284,
      height: 2778,
      hasAlpha: false,
    });
  });
});
