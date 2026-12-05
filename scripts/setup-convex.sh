#!/usr/bin/env bash
# setup-convex.sh — Extract admin key from the running Convex container,
# update .env.local, deploy functions, and seed data.
#
# Usage:
#   ./scripts/setup-convex.sh             # after docker compose up convex-backend
#   ./scripts/setup-convex.sh --seed      # also seed plans, pricing, and prompts

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WEB_DIR="$REPO_ROOT/web"
ENV_FILE="$WEB_DIR/.env.local"
SEED="false"
for arg in "$@"; do
  case "$arg" in
    --seed) SEED="true" ;;
  esac
done

CONVEX_URL="${CONVEX_SELF_HOSTED_URL:-http://127.0.0.1:3232}"
CONTAINER="${CONVEX_CONTAINER:-codebasedesign-convex-backend-1}"

set_env_value() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  awk -v key="$key" -v value="$value" '
    BEGIN { replaced = 0 }
    $0 ~ "^" key "=" {
      print key "=" value
      replaced = 1
      next
    }
    { print }
    END {
      if (!replaced) print key "=" value
    }
  ' "$ENV_FILE" > "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# ─── 1. Wait for Convex to be healthy ──────────────────────────
echo "⏳ Waiting for Convex at $CONVEX_URL..."
for i in $(seq 1 30); do
  if curl -sf "$CONVEX_URL/version" >/dev/null 2>&1; then
    echo "✅ Convex is healthy"
    break
  fi
  if [ "$i" -eq 30 ]; then
    echo "❌ Convex did not become healthy after 30s"
    exit 1
  fi
  sleep 1
done

# ─── 2. Extract admin key ──────────────────────────────────────
echo "🔑 Extracting admin key from container..."
ADMIN_KEY=$(docker exec "$CONTAINER" bash -c 'cd /convex && bash generate_admin_key.sh 2>/dev/null' | grep '^convex-self-hosted|')

if [ -z "$ADMIN_KEY" ]; then
  echo "❌ Could not extract admin key from $CONTAINER"
  exit 1
fi
echo "   Key: ${ADMIN_KEY:0:30}..."

# ─── 3. Update .env.local ──────────────────────────────────────
if [ -f "$ENV_FILE" ]; then
  set_env_value "CONVEX_SELF_HOSTED_ADMIN_KEY" "$ADMIN_KEY"
  set_env_value "NEXT_PUBLIC_CONVEX_URL" "$CONVEX_URL"
  set_env_value "CONVEX_SELF_HOSTED_URL" "$CONVEX_URL"
  set_env_value "CONVEX_SELF_HOSTED_ADMIN_KEY_PROD" "$ADMIN_KEY"
  echo "✅ Updated $ENV_FILE"
else
  echo "⚠️  $ENV_FILE not found — write the key manually"
fi

# ─── 4. Deploy Convex functions ────────────────────────────────
echo "🚀 Deploying Convex functions..."
cd "$WEB_DIR"
./node_modules/.bin/convex deploy \
  --admin-key "$ADMIN_KEY" \
  --url "$CONVEX_URL" \
  --cmd 'echo ok' 2>&1

echo "✅ Convex functions deployed"

# ─── 5. Seed data (optional) ──────────────────────────────────
if [ "$SEED" = "true" ]; then
  echo "🌱 Seeding plans, model pricing, and prompts..."

  env \
    CONVEX_SELF_HOSTED_ADMIN_KEY="$ADMIN_KEY" \
    CONVEX_SELF_HOSTED_URL="$CONVEX_URL" \
    node scripts/seed-convex.mjs

  env \
    NEXT_PUBLIC_CONVEX_URL="$CONVEX_URL" \
    CONVEX_SELF_HOSTED_URL="$CONVEX_URL" \
    CONVEX_SELF_HOSTED_ADMIN_KEY="$ADMIN_KEY" \
    ./node_modules/.bin/tsx scripts/seed-prompts.ts

  echo "✅ Seed complete"
fi

echo ""
echo "Done. Restart the dev server to pick up the new admin key."
