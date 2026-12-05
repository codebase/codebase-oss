#!/usr/bin/env bash
# Atomic-swap deploy for the codebase-frontend Next.js app.
#
# Builds into .next.new (sidecar), swaps it into .next on success,
# reloads PM2, smoke-tests the running server, and rolls back if the
# new build can't serve. Production stays on the old .next throughout
# the build phase — no more 500s while webpack chews through 1000+
# modules.
#
# Usage:
#   ./scripts/deploy-web.sh                  # build with whatever's in HEAD
#   SKIP_BUILD=1 ./scripts/deploy-web.sh     # swap an already-built .next.new
#   PORT=3002 ./scripts/deploy-web.sh        # override smoke-test port
#
# Exit codes:
#   0 — deployed cleanly
#   1 — build failed (no swap performed; old .next untouched)
#   2 — smoke test failed; rolled back to previous .next

set -euo pipefail

cd "$(dirname "$0")/.."
WEB_DIR="$(pwd)/web"
PORT="${PORT:-3002}"
PM2_APP="${PM2_APP:-codebase-frontend}"
HEALTH_URL="http://127.0.0.1:${PORT}/"
HEALTH_RETRIES=12        # 12 × 5s = 60s grace for Next start
HEALTH_DELAY=5

cd "$WEB_DIR"

# 1. Build into a sidecar dir. distDir is read from NEXT_DIST_DIR by
#    next.config.ts; if next.config doesn't honor it, the build falls
#    back to the default .next (and this script becomes a no-op swap).
if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo "→ Building into .next.new (production won't see this until swap)"
  rm -rf .next.new
  mkdir -p .next.new/cache
  # Seed the webpack + SWC cache from the live build so incremental
  # compilation works (~5-8 min instead of 45+ min cold).
  [ -d .next/cache/webpack ] && cp -a .next/cache/webpack .next.new/cache/webpack && echo "  (seeded webpack cache)"
  [ -d .next/cache/swc ]     && cp -a .next/cache/swc     .next.new/cache/swc     && echo "  (seeded SWC cache)"
  NEXT_DIST_DIR=.next.new npm run build
fi

if [ ! -f .next.new/BUILD_ID ]; then
  echo "✗ Build did not produce .next.new/BUILD_ID — aborting before swap"
  exit 1
fi

# 2. Atomic swap. mv on the same filesystem is rename(2) which is
#    atomic w.r.t. concurrent reads. Window where .next is missing:
#    the few ms between the two mvs. Next's running process holds
#    open file descriptors and won't notice until reload.
TS="$(date +%s)"
echo "→ Swapping .next ↔ .next.new (timestamp $TS)"
[ -d .next ] && mv .next ".next.old.$TS"
mv .next.new .next

# 3. Reload PM2. graceful reload, not restart, so no downtime.
echo "→ pm2 reload $PM2_APP"
pm2 reload "$PM2_APP"

# 4. Smoke test. Retry until Next.js binds the port.
echo "→ Health-checking $HEALTH_URL"
ok=""
for i in $(seq 1 "$HEALTH_RETRIES"); do
  sleep "$HEALTH_DELAY"
  code="$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL" || true)"
  if [ "$code" = "200" ] || [ "$code" = "307" ] || [ "$code" = "308" ]; then
    echo "✓ HTTP $code (attempt $i)"
    ok=1
    break
  fi
  echo "  attempt $i: HTTP $code (waiting)"
done

if [ -z "$ok" ]; then
  echo "✗ Health check failed after $((HEALTH_RETRIES * HEALTH_DELAY))s — rolling back"
  if [ -d ".next.old.$TS" ]; then
    mv .next ".next.bad.$TS"
    mv ".next.old.$TS" .next
    pm2 reload "$PM2_APP"
    echo "  rolled back to .next from before deploy"
  fi
  exit 2
fi

# 5. Clean up. Keep the previous good build for one cycle in case
#    we want to manually rollback; older ones get pruned.
if [ -d ".next.old.$TS" ]; then
  echo "→ Pruning previous builds (keeping the most recent one)"
  ls -1dt .next.old.* 2>/dev/null | tail -n +2 | xargs -r rm -rf
fi

echo "✓ Deployed cleanly"
