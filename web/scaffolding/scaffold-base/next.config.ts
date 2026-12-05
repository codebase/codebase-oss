import { type NextConfig } from "next";

const previewBasePath = process.env.CODEBASE_PREVIEW_BASE_PATH || "";

// Pin Next's workspace-root inference to THIS project. Generated projects live
// inside the codebase monorepo; without this, Next walks up the tree, finds the
// host repo's lockfiles first, and crashes patching them on every build. This
// is the same guard the other Next scaffolds use — do not remove.
const config: NextConfig = {
  reactStrictMode: true,
  basePath: previewBasePath,
  output: "export",
  trailingSlash: true,
  assetPrefix: process.env.NODE_ENV === "production" ? "." : undefined,
  images: { unoptimized: true },
  outputFileTracingRoot: process.cwd(),
  // Type-checking still runs and gates the build; ESLint does not. (Inside this
  // monorepo `next build` otherwise resolves the host's eslint-config-next and
  // crashes — and the Base secrets scan in .codebase is the real gate.)
  eslint: { ignoreDuringBuilds: true },
};

export default config;
