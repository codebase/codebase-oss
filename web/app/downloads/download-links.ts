export const DOWNLOAD_RELEASES_URL = '/changelog';
export const EXTENSION_VERSION = 'v0.1.0';
export const EXTENSION_ASSET_NAME = 'codebase-chat-extension.zip';
export const LATEST_EXTENSION_DOWNLOAD_URL = '/downloads/codebase-chat-extension-v0.1.0.zip';
export const LATEST_EXTENSION_RELEASE_URL = '/changelog';
export const LATEST_EXTENSION_SHA256 =
  '5450ef26d229ae55cf0d9ed00c51ba5e56643b0ab95dd2b474bbbd1342110706';

export const DESKTOP_MACOS_ARM64_VERSION = 'v0.1.0';
export const DESKTOP_MACOS_ARM64_DOWNLOAD_URL = '/downloads/Codebase_0.1.0_aarch64.dmg';
export const DESKTOP_MACOS_ARM64_RELEASE_URL = '/changelog';
export const DESKTOP_MACOS_ARM64_SHA256 =
  '4efc52ebe42d692e5c2a6ece64836e65d189549ea0850d3d996d71ff41b23a98';
export const DOWNLOAD_CHECKSUMS_URL = '/downloads/checksums.txt';

// Desktop (Tauri) downloads — populated once Phase 5 of feature-tauri-v2-desktop-mobile.md
// ships signed direct downloads to download.codebase.dev. Until then the URLs resolve to
// the GitHub releases page so the link target is never broken.
export const DESKTOP_VERSION = 'v0.1.0';
export const DESKTOP_BASE_URL = 'https://download.codebase.design/desktop';

export type DesktopArch = 'macos-arm64' | 'macos-x64' | 'windows-x64' | 'linux-x64-appimage' | 'linux-x64-deb';

export const DESKTOP_DOWNLOAD_URLS: Record<DesktopArch, string> = {
  // Apple Silicon (M1/M2/M3/M4) — native arm64 build
  'macos-arm64': DESKTOP_MACOS_ARM64_DOWNLOAD_URL,
  // Intel — x86_64 build
  'macos-x64': `${DESKTOP_BASE_URL}/${DESKTOP_VERSION}/Codebase_${DESKTOP_VERSION}_x64.dmg`,
  'windows-x64': `${DESKTOP_BASE_URL}/${DESKTOP_VERSION}/Codebase_${DESKTOP_VERSION}_x64-setup.exe`,
  'linux-x64-appimage': `${DESKTOP_BASE_URL}/${DESKTOP_VERSION}/Codebase_${DESKTOP_VERSION}_amd64.AppImage`,
  'linux-x64-deb': `${DESKTOP_BASE_URL}/${DESKTOP_VERSION}/Codebase_${DESKTOP_VERSION}_amd64.deb`,
};

// Browser auto-detection — best-effort; falls back to 'macos-arm64' since that is the
// majority of new Macs sold. Apple Silicon Macs report 'arm' or 'arm64' in many UAs but
// Safari masks this; we guess by checking platform string + heuristics.
export function guessMacArch(userAgent: string, platform?: string): 'macos-arm64' | 'macos-x64' {
  const ua = userAgent.toLowerCase();
  const plat = (platform || '').toLowerCase();
  // Explicit ARM signals
  if (ua.includes('arm64') || plat.includes('arm')) return 'macos-arm64';
  // Explicit Intel signals
  if (ua.includes('intel mac') || ua.includes('x86_64') || plat.includes('intel')) return 'macos-x64';
  // Default to Apple Silicon — represents the majority of new sales since 2020
  return 'macos-arm64';
}
