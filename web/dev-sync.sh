#!/usr/bin/env bash
set -euo pipefail
#
# dev-sync.sh — Push latest commits, deploy Convex, restart backend.
#
# Usage:
#   ./dev-sync.sh           One-shot sync
#   ./dev-sync.sh watch     Watch for changes and auto-sync every 60s
#

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'; BLUE='\033[0;34m'; DIM='\033[0;90m'; NC='\033[0m'
info()  { echo -e "${BLUE}▸${NC} $*"; }
ok()    { echo -e "${GREEN}✔${NC} $*"; }
warn()  { echo -e "${YELLOW}⚠${NC} $*"; }
fail()  { echo -e "${RED}✖${NC} $*"; }
dim()   { echo -e "${DIM}$*${NC}"; }

sync_once() {
  local ts
  ts=$(date +%H:%M:%S)

  # 1. Check for unpushed commits
  local ahead
  ahead=$(git rev-list --count origin/dev..HEAD 2>/dev/null || echo 0)

  if [ "$ahead" -gt 0 ]; then
    info "[$ts] Pushing $ahead commit(s)..."
    git push origin dev --quiet 2>&1
    ok "Pushed"
  else
    dim "[$ts] No unpushed commits"
  fi

  # 2. Deploy Convex if schema/functions changed since last deploy
  local convex_changed
  convex_changed=$(git diff --name-only HEAD~"${ahead:-1}"..HEAD 2>/dev/null | grep "^web/convex/" | head -1 || true)

  if [ -n "$convex_changed" ] || [ "$1" = "--force" ]; then
    info "[$ts] Deploying Convex functions..."
    rm -f convex/_generated/_generated 2>/dev/null
    local key
    key=$(grep '^CONVEX_SELF_HOSTED_ADMIN_KEY=' .env.local 2>/dev/null | cut -d= -f2-)
    if [ -z "$key" ]; then
      fail "No admin key in .env.local"
      return 1
    fi
    CONVEX_SELF_HOSTED_ADMIN_KEY="$key" \
      node_modules/.bin/convex dev --url http://127.0.0.1:3232 --once 2>&1 | tail -2
    ok "Convex deployed"
  fi

  # 3. Restart backend if backend code changed
  local backend_changed
  backend_changed=$(git diff --name-only HEAD~"${ahead:-1}"..HEAD 2>/dev/null | grep "^web/backend/" | head -1 || true)

  if [ -n "$backend_changed" ] || [ -n "$convex_changed" ] || [ "$1" = "--force" ]; then
    info "[$ts] Restarting backend..."
    bash dev.sh restart backend 2>&1 | tail -1
  fi

  # 4. Health check
  sleep 3
  local health
  health=$(curl -sf http://127.0.0.1:3001/health 2>/dev/null | head -c 50 || echo "UNREACHABLE")
  if echo "$health" | grep -q '"status":"ok"'; then
    ok "[$ts] Backend healthy"
  elif echo "$health" | grep -q '"status":"degraded"'; then
    warn "[$ts] Backend degraded (LLM probe)"
  else
    fail "[$ts] Backend unhealthy: $health"
  fi
}

case "${1:-sync}" in
  sync)
    sync_once "${2:---auto}"
    ;;
  watch)
    info "Watching for changes — sync every 60s (Ctrl+C to stop)"
    sync_once --force
    while true; do
      sleep 60
      sync_once --auto 2>&1 || warn "Sync failed, retrying next cycle"
    done
    ;;
  *)
    echo "Usage: $0 [sync|watch]"
    ;;
esac
