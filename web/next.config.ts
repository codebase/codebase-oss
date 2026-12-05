import type { NextConfig } from "next";
import { createRequire } from "module";
import { dirname } from "path";
import { fileURLToPath } from "url";
import { withSentryConfig } from "@sentry/nextjs";
import { createMDX } from "fumadocs-mdx/next";
import createNextIntlPlugin from "next-intl/plugin";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = require("./package.json") as { version: string };
const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
  openAnalyzer: false,
});

// Points next-intl at the request config used by Server Components and the
// app router runtime. Without this hook getRequestConfig is never invoked.
const withNextIntl = createNextIntlPlugin("./i18n/request.ts");
const withMDX = createMDX({ configPath: './source.config.ts' });
const DEFAULT_BACKEND_HTTP_BASE = 'http://localhost:3001';

/**
 * Registrable domain that serves each project's preview on its own origin
 * (p-<projectId>.<domain>). Empty means the legacy same-origin /preview/ path.
 */
function getPreviewDomain(): string {
  const raw = String(process.env.NEXT_PUBLIC_PREVIEW_DOMAIN || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(raw) ? raw : '';
}

/**
 * Short commit of the bundle being built, exposed to the client.
 *
 * A Game Studio bug once cost a full deploy cycle to diagnose, because there
 * was no way to tell a stale bundle from a code defect by looking at the page.
 * A SHA in the UI answers "is the fix even deployed yet?" in one look. Falls
 * back through the CI-provided variables, then to the local git checkout.
 */
function buildSha(): string {
  const fromEnv = process.env.NEXT_PUBLIC_GIT_COMMIT
    || process.env.VERCEL_GIT_COMMIT_SHA
    || process.env.GITHUB_SHA;
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    return require('child_process')
      .execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

function isRewriteDestinationBase(value: string | undefined): value is string {
  return !!value && (/^(https?:\/\/|\/)/).test(value);
}

function getBackendRewriteBase() {
  const backendBase = [
    process.env.BACKEND_HTTP_BASE,
    process.env.NEXT_PUBLIC_API_BASE_URL,
    process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE,
  ].find(isRewriteDestinationBase) ?? DEFAULT_BACKEND_HTTP_BASE;

  return backendBase.replace(/\/+$/, '');
}

function localConnectSourcesFromUrl(value: string | undefined): string[] {
  if (!value) return [];

  try {
    const url = new URL(value);
    const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (!isLocal || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      return [];
    }

    const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return [url.origin, `${wsProtocol}//${url.host}`];
  } catch {
    return [];
  }
}

export function getCspConnectSrc(nodeEnv = process.env.NODE_ENV): string[] {
  const connectSrc = ["'self'", 'wss:', 'https:'];

  if (nodeEnv !== 'production') {
    connectSrc.push(
      'http://localhost:*',
      'http://127.0.0.1:*',
      'ws://localhost:*',
      'ws://127.0.0.1:*',
    );
  }

  const configuredLocalSources = [
    getBackendRewriteBase(),
    process.env.NEXT_PUBLIC_CONVEX_URL,
    process.env.CONVEX_SELF_HOSTED_URL,
  ].flatMap(localConnectSourcesFromUrl);

  return [...new Set([...connectSrc, ...configuredLocalSources])];
}

const nextConfig: NextConfig = {
  allowedDevOrigins: ['127.0.0.1'],
  // Prefer blocking metadata for Lighthouse and common link-preview crawlers
  // so public SEO checks get head tags instead of streamed metadata when
  // Next.js classifies the request as bot-like.
  htmlLimitedBots: /HeadlessChrome|Chrome-Lighthouse|Twitterbot|Slackbot|Bingbot|facebookexternalhit/i,
  // Sidecar build target: scripts/deploy-web.sh sets NEXT_DIST_DIR=.next.new
  // so the build writes to a sidecar dir while production keeps reading the
  // current .next/. The deploy script atomically swaps once BUILD_ID lands.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  env: {
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION || pkg.version,
    NEXT_PUBLIC_BUILD_SHA: buildSha(),
    QA_TOKEN: process.env.QA_TOKEN || '',
  },
  // Turbopack configuration
  turbopack: {
    root: __dirname,
    resolveAlias: {
      // MetaMask SDK (via @wagmi/connectors → rainbowkit) imports a React
      // Native storage backend that is unreachable on web. Alias it to a
      // noop so Turbopack stops failing the build with "Module not found".
      '@react-native-async-storage/async-storage': './lib/stubs/async-storage-noop.js',
    },
  },

  // Preserve /api-docs/ as the canonical URL for the owned route-handler shell.
  skipTrailingSlashRedirect: true,

  experimental: {
    // kaspa-dev's production graph is large enough that default webpack
    // memory behavior can hit the CI Node heap ceiling during next build.
    webpackMemoryOptimizations: true,
  },

  // Same-origin proxy for the preview iframe — local development only.
  //
  // Generated apps are untrusted code. On the platform origin they can call
  // platform endpoints with the viewer's cookies, so once
  // NEXT_PUBLIC_PREVIEW_DOMAIN is set every preview loads from its own
  // origin and this rewrite is dropped entirely.
  //
  // Without this, the iframe loads from the backend host (e.g. :3001) while
  // the workspace runs on the Next host (:3000). Different origins mean the
  // parent cannot read `iframe.contentDocument`, which silently breaks the
  // visual editing tools (Edit Text / Tweaks / Knobs) — pickTarget reads the
  // iframe DOM via elementFromPoint, gets null cross-origin, and clicks no-op.
  //
  // Routing /preview/* through Next puts the iframe on the same origin as
  // the parent so contentDocument access succeeds. The backend stays the
  // source of truth for what's served — Next just rewrites the request.
  async redirects() {
    const previewDomain = getPreviewDomain();
    if (!previewDomain) return [];
    // Shared /preview/<id>/ links keep working by moving to the project's
    // own origin, which enforces its own access rules. That origin is
    // p-<id>.<domain> (lib/previewOrigin.ts); a bare <id>.<domain> is the
    // published site, not the live preview.
    const id = ':id([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)';
    return [
      { source: `/preview/${id}`, destination: `https://p-:id.${previewDomain}/preview/:id/`, permanent: false },
      { source: `/preview/${id}/:path*`, destination: `https://p-:id.${previewDomain}/preview/:id/:path*`, permanent: false },
    ];
  },

  async rewrites() {
    if (getPreviewDomain()) return [];
    const backendBase = getBackendRewriteBase();
    return [
      { source: '/preview/:path*', destination: `${backendBase}/preview/:path*` },
    ];
  },

  // Ensure legal draft markdown files (read via fs in app/{terms,privacy,dpa}/page.tsx)
  // are included in the production server bundle. Without this, the tracer can miss
  // files loaded by runtime-computed paths.
  outputFileTracingIncludes: {
    '/terms': ['./content/legal/terms-of-service.draft.md'],
    '/privacy': ['./content/legal/privacy-policy.draft.md'],
    '/dpa': ['./content/legal/dpa.draft.md'],
  },

  // Type errors now fail the build — the project typechecks clean under
  // strict flags. ESLint still has a backlog of warnings to clear before
  // it can gate too, so it stays advisory at build time for now.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },

  // Security headers. The production reverse proxy ships zero of these
  // today (verified with curl), so duplication risk is nil. CSP is
  // enforcing by default; set CSP_REPORT_ONLY=1 to temporarily revert
  // while allowlisting a new legitimate production origin.
  async headers() {
    const connectSrc = getCspConnectSrc();
    const previewDomain = getPreviewDomain();
    const previewFrameSrc = previewDomain ? ` https://*.${previewDomain}` : '';

    // CSP — start permissive enough that real workloads (Stripe checkout,
    // Sentry tunnel via /monitoring, Convex websockets, RainbowKit /
    // wallet libs) keep working while we observe what hits the policy.
    // Tighten by trimming 'unsafe-inline' / 'unsafe-eval' in script-src
    // and narrowing connect-src once a week of report-only data is in.
    const csp = [
      "default-src 'self'",
      // 'unsafe-inline' + 'unsafe-eval' kept in report-only because
      // Next.js runtime + RainbowKit/wagmi generate inline + eval'd code.
      // Move to a nonce-based policy before flipping to enforcing.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.stripe.com https://browser.sentry-cdn.com https://*.sentry.io https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https: blob:",
      "font-src 'self' data:",
      `connect-src ${connectSrc.join(' ')}`,
      `frame-src 'self' https://js.stripe.com https://hooks.stripe.com${previewFrameSrc}`,
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join('; ');
    // Enforce by default — even with 'unsafe-inline' / 'unsafe-eval'
    // still allowed for the Next runtime + wagmi, this blocks scripts
    // from non-allowlisted origins which is a real protection against
    // compromised-dep XSS. Set CSP_REPORT_ONLY=1 to revert to Report-
    // Only if a deploy surfaces a new legitimate origin we need to
    // allow first.
    const cspKey = process.env.CSP_REPORT_ONLY === '1'
      ? 'Content-Security-Policy-Report-Only'
      : 'Content-Security-Policy';

    return [
      {
        source: '/vendor/scalar/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/:path*',
        headers: [
          // Pin HTTPS for 2 years, include subdomains, submit to preload list.
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          // MIME-sniffing protection — stops stylesheet/script mis-typing.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Leak only the origin on cross-origin navigations; full URL on same-origin.
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Disable powerful APIs the app never uses; browsing-topics opts out of FLoC.
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), browsing-topics=()' },
          // Allow same-origin framing (in-app preview iframes) but block cross-site clickjacking.
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: cspKey, value: csp },
        ],
      },
      // Installers are stable URLs whose contents can change between CLI
      // releases. Never let a browser or edge cache serve an old script.
      ...['/install.sh', '/install.ps1'].map(source => ({
        source,
        headers: [
          { key: 'Cache-Control', value: 'no-store, max-age=0' },
        ],
      })),
      // Static public assets get 30-day browser cache + CDN cache. These
      // rarely change; when they do, filenames should change too. Lighthouse
      // was flagging /hero-dashboard.png at a 4h TTL.
      // One rule per extension — path-to-regexp v6 in Next 15 only matched
      // the first entry of a `{.a,.b,.c}` suffix group in practice.
      ...['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'ico', 'woff', 'woff2', 'ttf', 'eot', 'otf', 'mp4', 'webm', 'dmg', 'zip'].map(ext => ({
        source: `/:path*.${ext}`,
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' },
        ],
      })),
    ];
  },

  // Webpack configuration for better compatibility
  webpack: (config, { dev, isServer }) => {
    // Handle fs fallback for production builds
    if (!dev && !isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
      };
    }

    // Mirror the Turbopack alias for production builds: MetaMask SDK
    // imports @react-native-async-storage/async-storage which doesn't
    // exist on web. Point it at the noop stub.
    config.resolve.alias = {
      ...config.resolve.alias,
      '@react-native-async-storage/async-storage': require('path').resolve(
        __dirname,
        'lib/stubs/async-storage-noop.js',
      ),
      // pino treats pino-pretty as an optional Node-only formatter. WalletConnect
      // pulls pino into the client graph through wagmi; alias the optional
      // formatter away so dev rebuilds do not repeatedly try to resolve it.
      'pino-pretty': false,
    };

    // Suppress specific warnings in development
    if (dev) {
      config.ignoreWarnings = [
        { module: /node_modules\/@lit\/reactive-element/ },
        { module: /node_modules\/ox\/_esm\/tempo\/internal\/virtualMasterPool/ },
      ];
    }

    return config;
  },

  // Environment-specific settings
  ...(process.env.NODE_ENV === 'production' && {
    // Production optimizations
    compiler: {
      removeConsole: process.env.NODE_ENV === 'production',
    },
    // Disable x-powered-by header
    poweredByHeader: false,
  }),
};

// Always wrap with withSentryConfig so sentry.client.config.ts / sentry.server.config.ts
// are injected into the bundle regardless of source-map upload availability.
// SENTRY_AUTH_TOKEN is only required for uploading source maps — not for error capture.
const sentryConfig = {
  // Sentry organization and project (needed for source map upload)
  org: process.env.SENTRY_ORG || '',
  project: process.env.SENTRY_PROJECT || '',

  // Only upload source maps when auth token is available; suppress warnings otherwise
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.SENTRY_AUTH_TOKEN,

  // Upload source maps for better error traces
  widenClientFileUpload: true,

  // Automatically instrument server components
  autoInstrumentServerFunctions: true,

  // Route browser requests to Sentry through a Next.js rewrite
  // to avoid ad-blockers
  tunnelRoute: '/monitoring',

  // Hides source maps from generated client bundles
  hideSourceMaps: true,

  // Automatically tree-shake Sentry logger from bundles
  disableLogger: true,
};

// Skip Sentry's compile-time instrumentation in dev / CI so the
// webpack plugin doesn't add 2-3 minutes per cold-cache build. The
// runtime sentry.client/server.config.ts files still gate on
// NEXT_PUBLIC_SENTRY_DSN at boot, so this only affects build perf.
// Production builds (or any env that explicitly sets
// SENTRY_INSTRUMENT=true) keep full instrumentation.
const SHOULD_INSTRUMENT = process.env.SENTRY_INSTRUMENT === 'true'
  || (process.env.NODE_ENV === 'production' && process.env.SENTRY_INSTRUMENT !== 'false');

export default SHOULD_INSTRUMENT
  ? withSentryConfig(withNextIntl(withBundleAnalyzer(withMDX(nextConfig))), sentryConfig)
  : withNextIntl(withBundleAnalyzer(withMDX(nextConfig)));
