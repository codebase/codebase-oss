import { type NextConfig } from "next"

const previewBasePath = process.env.CODEBASE_PREVIEW_BASE_PATH || ""

// Pin Next.js's workspace-root inference to THIS project. Without it Next
// walks up the filesystem looking for a package-lock.json and (because our
// generated projects live inside the codebase monorepo) keeps finding our
// host repo's lockfiles first. That triggers the "Failed to patch
// lockfile" + `TypeError: Cannot read properties of undefined (reading
// 'os')` crash on every build, which is what flunked QA for nextjs
// scaffolds in production. process.cwd() is Next.js's own project root at
// build time, which is exactly what we want and works under both the
// SWC-loaded TS path and the legacy compiled-JS path.
//
// Codebase hosting serves the production build as a static export (`out/`),
// so `next build` exports; `next dev` (the live preview) keeps the full server.
const config: NextConfig = {
  reactStrictMode: true,
  basePath: previewBasePath,
  ...(process.env.NODE_ENV === "production" ? { output: "export" as const } : {}),
  trailingSlash: true,
  images: { unoptimized: true },
  outputFileTracingRoot: process.cwd(),
  logging: {
    fetches: {
      fullUrl: true,
    },
  },
}

export default config
