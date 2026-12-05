import { type NextRequest, NextResponse } from "next/server";

const DEFAULT_FARCASTER_HOST = "base.codebase.design";
const HOSTED_MANIFEST_PATH = /^\/miniapps\/hosted-manifest\/[A-Za-z0-9_-]+\/?$/;

function configuredHost() {
  return (process.env.FARCASTER_BASE_BUILDER_HOST || DEFAULT_FARCASTER_HOST)
    .trim()
    .toLowerCase();
}

function requestHost(request: NextRequest) {
  const rawHost = request.headers.get("host") || request.nextUrl.host;
  try {
    return new URL(`https://${rawHost}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function unavailable(status: 404 | 503) {
  return NextResponse.json(
    { error: status === 404 ? "not found" : "Farcaster manifest is not configured" },
    { status, headers: { "cache-control": "no-store" } },
  );
}

export function hostedManifestUrl() {
  const raw = process.env.FARCASTER_BASE_BUILDER_MANIFEST_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:"
      || url.hostname !== "api.farcaster.xyz"
      || !HOSTED_MANIFEST_PATH.test(url.pathname)
      || url.search
      || url.hash
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  if (requestHost(request) !== configuredHost()) return unavailable(404);
  const manifestUrl = hostedManifestUrl();
  if (!manifestUrl) return unavailable(503);
  return NextResponse.redirect(manifestUrl, 307);
}
