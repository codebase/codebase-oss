export const dynamic = 'force-dynamic';

interface ServiceCheck {
  ok: boolean;
  status?: number | string;
  latencyMs?: number;
  error?: string;
}

interface DebugReport {
  timestamp: string;
  env: string;
  checks: {
    backend: ServiceCheck;
    convex: ServiceCheck;
    redis: ServiceCheck;
    auth: ServiceCheck;
  };
  config: {
    backendHttpBase: string | undefined;
    convexUrl: string | undefined;
    nextauthUrl: string | undefined;
    nodeEnv: string | undefined;
  };
  git: {
    commit: string;
  };
}

async function checkUrl(url: string, timeoutMs = 4000): Promise<ServiceCheck> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      // allow self-signed certs when running on VPS with Caddy internal TLS
      // Next.js server-side fetch goes direct (loopback), no TLS needed
    });
    return { ok: res.ok, status: res.status, latencyMs: Date.now() - start };
  } catch (err) {
    return { ok: false, error: String(err), latencyMs: Date.now() - start };
  }
}

export async function GET() {
  // Public monitoring belongs on /api/health. This endpoint contains a
  // diagnostic topology report and is intentionally unavailable in prod.
  if (process.env.NODE_ENV === 'production') {
    return new Response(null, { status: 404 });
  }

  const report: DebugReport = {
    timestamp: new Date().toISOString(),
    env: process.env.NODE_ENV ?? 'unknown',
    checks: {
      backend: { ok: false },
      convex: { ok: false },
      redis: { ok: false },
      auth: { ok: false },
    },
    config: {
      backendHttpBase: process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE,
      convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL,
      nextauthUrl: process.env.NEXTAUTH_URL,
      nodeEnv: process.env.NODE_ENV,
    },
    git: {
      // injected at build time by next.config.ts or falls back to env
      commit: process.env.NEXT_PUBLIC_GIT_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'unknown',
    },
  };

  // ── Backend health ────────────────────────────────────────────────────
  report.checks.backend = await checkUrl('http://127.0.0.1:3001/health');

  // ── Convex (self-hosted) ─────────────────────────────────────────────
  const convexBase = process.env.CONVEX_SELF_HOSTED_URL ?? 'http://127.0.0.1:3210';
  report.checks.convex = await checkUrl(`${convexBase}/version`);

  // ── Redis ─────────────────────────────────────────────────────────────
  // We can't do a raw TCP ping from Next.js easily, so we call the
  // backend's health endpoint and infer Redis from it, or just mark ok
  // if backend is healthy (backend connects to Redis on startup).
  report.checks.redis = report.checks.backend.ok
    ? { ok: true, status: 'via-backend' }
    : { ok: false, error: 'backend unhealthy — cannot verify Redis' };

  // ── NextAuth session endpoint ─────────────────────────────────────────
  report.checks.auth = await checkUrl('http://127.0.0.1:3002/api/auth/session');

  const allOk = Object.values(report.checks).every((c) => c.ok);

  return Response.json(report, {
    status: allOk ? 200 : 207,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
