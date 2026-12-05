import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { GET, hostedManifestUrl } from "./.well-known/farcaster.json/route";

const originalHost = process.env.FARCASTER_BASE_BUILDER_HOST;
const originalManifestUrl = process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL;

function request(host: string) {
  return new NextRequest("https://codebase.design/.well-known/farcaster.json", {
    headers: { host },
  });
}

afterEach(() => {
  if (originalHost === undefined) delete process.env.FARCASTER_BASE_BUILDER_HOST;
  else process.env.FARCASTER_BASE_BUILDER_HOST = originalHost;
  if (originalManifestUrl === undefined) delete process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL;
  else process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL = originalManifestUrl;
});

describe("Farcaster hosted manifest", () => {
  it("does not claim the primary Codebase domain", async () => {
    process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL =
      "https://api.farcaster.xyz/miniapps/hosted-manifest/manifest-1";
    expect((await GET(request("codebase.design"))).status).toBe(404);
  });

  it("fails closed on the dedicated host until configured", async () => {
    delete process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL;
    const response = await GET(request("base.codebase.design"));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("redirects the dedicated host to an approved hosted manifest", async () => {
    process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL =
      "https://api.farcaster.xyz/miniapps/hosted-manifest/manifest-1";
    const response = await GET(request("BASE.CODEBASE.DESIGN:443"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://api.farcaster.xyz/miniapps/hosted-manifest/manifest-1",
    );
  });

  it("rejects arbitrary redirect targets", () => {
    process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL =
      "https://example.com/miniapps/hosted-manifest/manifest-1";
    expect(hostedManifestUrl()).toBeNull();
  });
});
