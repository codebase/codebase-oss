#!/usr/bin/env bash
#
# dev.sh — Unified dev management for Codebase Design
#
# Usage:
#   ./dev.sh start          Start all services (Convex, backend, frontend)
#   ./dev.sh stop           Stop all services
#   ./dev.sh restart        Stop + start
#   ./dev.sh status         Show what's running
#   ./dev.sh logs [service] Tail logs (backend|frontend|convex)
#
#   ./dev.sh convex         Start Convex Docker only
#   ./dev.sh backend        Build tRPC + start backend only
#   ./dev.sh frontend       Start Next.js frontend only
#   ./dev.sh seed           Seed Convex tables (plans + models)
#   ./dev.sh deploy         Deploy Convex schema + functions
#
set -euo pipefail

# Auto-detect OrbStack Docker socket if DOCKER_HOST isn't already set
if [ -z "${DOCKER_HOST:-}" ] && [ -S "$HOME/.orbstack/run/docker.sock" ]; then
  export DOCKER_HOST="unix://$HOME/.orbstack/run/docker.sock"
fi

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/backend"
CONVEX_DOCKER="$ROOT/convex-docker"
LOG_DIR="/tmp/codebase-dev"
mkdir -p "$LOG_DIR"

# Colors
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'; BLUE='\033[0;34m'; NC='\033[0m'

info()  { echo -e "${BLUE}▸${NC} $*"; }
ok()    { echo -e "${GREEN}✔${NC} $*"; }
warn()  { echo -e "${YELLOW}⚠${NC} $*"; }
fail()  { echo -e "${RED}✖${NC} $*"; }

# ─── Convex admin key (read from .env.local or generate) ────────────
get_admin_key() {
  local key
  key=$(grep '^CONVEX_SELF_HOSTED_ADMIN_KEY=' "$ROOT/.env.local" 2>/dev/null | cut -d= -f2-)
  if [ -z "$key" ]; then
    warn "No admin key in .env.local — generate one with: ./dev.sh deploy"
    return 1
  fi
  echo "$key"
}

# ─── Service management ─────────────────────────────────────────────

start_convex() {
  info "Starting Convex Docker + Redis..."
  cd "$CONVEX_DOCKER"
  docker compose up -d 2>&1
  ok "Convex backend:   http://127.0.0.1:3232"
  ok "Convex dashboard: http://127.0.0.1:6791"
  ok "Redis:            redis://127.0.0.1:6379"
}

stop_convex() {
  info "Stopping Convex Docker + Redis..."
  cd "$CONVEX_DOCKER"
  docker compose down 2>&1
  ok "Convex + Redis stopped"
}

start_backend() {
  info "Building tRPC types..."
  cd "$BACKEND"
  npx tsc 2>&1
  # Symlink only convex/_generated into dist/ so compiled imports resolve.
  # Do NOT symlink the entire convex/ dir — tsc output would pollute the source.
  mkdir -p dist/convex 2>/dev/null || true
  ln -sf ../../../convex/_generated dist/convex/_generated 2>/dev/null || true
  # Clean any stale compiled artifacts from convex/ that break Convex bundling
  find "$ROOT/convex" -maxdepth 1 \( -name '*.js' -o -name '*.js.map' -o -name '*.d.ts' -o -name '*.d.ts.map' \) -delete 2>/dev/null || true
  ok "tRPC build complete"

  # Kill any existing backend — by PID file first, then port, then pattern
  if [ -f "$LOG_DIR/backend.pid" ]; then
    kill "$(cat "$LOG_DIR/backend.pid")" 2>/dev/null || true
    rm -f "$LOG_DIR/backend.pid"
  fi
  pkill -f "node.*server\.js" 2>/dev/null || true
  # Ensure port 3001 is free
  lsof -ti :3001 -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
  sleep 1

  # Load .env.local safely (handles special chars like | in values)
  if [ -f "$ROOT/.env.local" ]; then
    while IFS='=' read -r key value; do
      # Skip comments and blank lines
      [[ -z "$key" || "$key" =~ ^# ]] && continue
      export "$key=$value"
    done < <(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$ROOT/.env.local")
  fi

  info "Starting backend..."
  cd "$BACKEND"
  node server.js > "$LOG_DIR/backend.log" 2>&1 &
  local pid=$!
  echo "$pid" > "$LOG_DIR/backend.pid"
  sleep 3

  if kill -0 "$pid" 2>/dev/null; then
    ok "Backend running (PID $pid): http://127.0.0.1:3001"
  else
    fail "Backend failed to start:"
    tail -5 "$LOG_DIR/backend.log" 2>/dev/null | sed 's/^/       /'
    return 1
  fi
}

stop_backend() {
  info "Stopping backend..."
  if [ -f "$LOG_DIR/backend.pid" ]; then
    kill "$(cat "$LOG_DIR/backend.pid")" 2>/dev/null || true
    rm -f "$LOG_DIR/backend.pid"
  fi
  pkill -f "node.*server\.js" 2>/dev/null || true
  ok "Backend stopped"
}

# The dev server builds into its own dist dir so a concurrent `next build`
# (which wipes .next) can't pull chunks out from under a running dev server.
DEV_DIST_DIR="${NEXT_DIST_DIR:-.next-dev}"

clean_frontend_cache_if_corrupt() {
  if [ ! -d "$ROOT/$DEV_DIST_DIR" ]; then
    return 0
  fi

  if ! ( cd "$ROOT" && node scripts/check-next-cache.mjs . "$DEV_DIST_DIR" > "$LOG_DIR/next-cache-check.log" 2>&1 ); then
    warn "Clearing corrupt Next.js cache"
    echo "       details: $LOG_DIR/next-cache-check.log"
    rm -rf "$ROOT/$DEV_DIST_DIR"
    ok "Removed stale $DEV_DIST_DIR cache"
  fi
}

start_frontend() {
  # Kill any existing frontend. Match on this project's binary path, not the
  # bare "next dev" string — that also matches other repos' dev servers.
  pkill -f "$ROOT/node_modules/.bin/next" 2>/dev/null && sleep 1 || true

  clean_frontend_cache_if_corrupt

  info "Starting Next.js frontend..."
  cd "$ROOT"
  npm run dev > "$LOG_DIR/frontend.log" 2>&1 &
  local pid=$!
  echo "$pid" > "$LOG_DIR/frontend.pid"
  sleep 3

  if kill -0 "$pid" 2>/dev/null; then
    ok "Frontend running (PID $pid): http://localhost:3000"
  else
    fail "Frontend failed to start — check: tail $LOG_DIR/frontend.log"
    return 1
  fi
}

stop_frontend() {
  info "Stopping frontend..."
  if [ -f "$LOG_DIR/frontend.pid" ]; then
    kill "$(cat "$LOG_DIR/frontend.pid")" 2>/dev/null || true
    rm -f "$LOG_DIR/frontend.pid"
  fi
  pkill -f "$ROOT/node_modules/.bin/next" 2>/dev/null || true
  ok "Frontend stopped"
}

# ─── Convex schema + seed ───────────────────────────────────────────

deploy_convex() {
  local key
  key=$(get_admin_key) || return 1

  # Clean stale tsc artifacts that collide with .ts source files
  find "$ROOT/convex" -maxdepth 1 \( -name '*.js' -o -name '*.js.map' -o -name '*.d.ts' -o -name '*.d.ts.map' \) -delete 2>/dev/null || true

  info "Deploying Convex schema..."
  cd "$ROOT"
  CONVEX_SELF_HOSTED_ADMIN_KEY="$key" \
    node_modules/.bin/convex dev --url http://127.0.0.1:3232 --once 2>&1
  ok "Schema deployed"
}

seed_convex() {
  local key
  key=$(get_admin_key) || return 1

  info "Seeding plans..."
  cd "$ROOT"
  CONVEX_SELF_HOSTED_ADMIN_KEY="$key" \
    node_modules/.bin/convex run plans:seed --url http://127.0.0.1:3232 2>&1

  info "Seeding model pricing..."
  CONVEX_SELF_HOSTED_ADMIN_KEY="$key" \
    node_modules/.bin/convex run modelPricing:seed --url http://127.0.0.1:3232 2>&1

  ok "Seed complete"
}

# ─── Status ──────────────────────────────────────────────────────────

show_status() {
  echo ""
  echo "  Codebase Design — Service Status"
  echo "  ─────────────────────────────────────"

  # Convex — probe the port directly so the check is agnostic to the
  # Compose project name (which defaults to the parent dir name, not
  # "convex-docker" when dev.sh is run from /web).
  if curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:3232/version"; then
    ok "Convex backend    :3232  (healthy)"
  else
    fail "Convex backend    not running"
  fi

  if curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:6791"; then
    ok "Convex dashboard  :6791"
  else
    fail "Convex dashboard  not running"
  fi

  # Redis — TCP ping via nc, or fall back to docker-ps substring match.
  if (echo PING | nc -w 1 127.0.0.1 6379 2>/dev/null | grep -q PONG) \
     || docker ps --filter "name=-redis-" --format '{{.Status}}' 2>/dev/null | grep -q "Up"; then
    ok "Redis             :6379  (healthy)"
  else
    fail "Redis             not running"
  fi

  # Backend
  if pgrep -f "node.*server\.js" > /dev/null 2>&1; then
    local bpid
    bpid=$(pgrep -f "node.*server\.js" | head -1)
    ok "Express backend   :3001  (PID $bpid)"
  else
    fail "Express backend   not running"
  fi

  # Frontend
  if pgrep -f "next dev" > /dev/null 2>&1; then
    local fpid
    fpid=$(pgrep -f "next dev" | head -1)
    ok "Next.js frontend  :3000  (PID $fpid)"
  else
    fail "Next.js frontend  not running"
  fi

  echo ""
}

# ─── Logs ────────────────────────────────────────────────────────────

show_logs() {
  local service="${1:-backend}"
  case "$service" in
    backend)  tail -f "$LOG_DIR/backend.log" ;;
    frontend) tail -f "$LOG_DIR/frontend.log" ;;
    convex)   cd "$CONVEX_DOCKER" && docker compose logs -f ;;
    *)        fail "Unknown service: $service (use backend|frontend|convex)" ;;
  esac
}

# ─── Main ────────────────────────────────────────────────────────────

case "${1:-help}" in
  start)
    case "${2:-all}" in
      all)
        start_convex
        deploy_convex
        start_backend
        start_frontend
        echo ""
        show_status
        ;;
      backend)  start_backend ;;
      frontend) start_frontend ;;
      convex)   start_convex ;;
      *)        fail "Unknown service: $2 (use backend|frontend|convex)" ;;
    esac
    ;;
  stop)
    case "${2:-all}" in
      all)
        stop_frontend
        stop_backend
        stop_convex
        ;;
      backend)  stop_backend ;;
      frontend) stop_frontend ;;
      convex)   stop_convex ;;
      *)        fail "Unknown service: $2 (use backend|frontend|convex)" ;;
    esac
    ;;
  restart)
    case "${2:-all}" in
      all)
        stop_frontend
        stop_backend
        start_backend
        start_frontend
        show_status
        ;;
      backend)
        stop_backend
        start_backend
        ;;
      frontend)
        stop_frontend
        start_frontend
        ;;
      convex)
        stop_convex
        start_convex
        ;;
      *)  fail "Unknown service: $2 (use backend|frontend|convex)" ;;
    esac
    ;;
  status)
    show_status
    ;;
  logs)
    show_logs "${2:-backend}"
    ;;
  # Legacy shorthand — still works
  convex)   start_convex ;;
  backend)  start_backend ;;
  frontend) start_frontend ;;
  seed)     seed_convex ;;
  deploy)   deploy_convex ;;
  -h|--help|help|*)
    echo "Usage: $0 <command> [service]"
    echo ""
    echo "Commands:"
    echo "  start   [service]   Start services (default: all)"
    echo "  stop    [service]   Stop services (default: all)"
    echo "  restart [service]   Restart services (default: backend + frontend)"
    echo "  status              Show running services"
    echo "  logs    [service]   Tail logs (backend|frontend|convex)"
    echo "  seed                Seed Convex tables (plans + models)"
    echo "  deploy              Deploy Convex schema + functions"
    echo ""
    echo "Services:"
    echo "  backend             Express API server (:3001)"
    echo "  frontend            Next.js dev server (:3000)"
    echo "  convex              Convex Docker backend (:3232)"
    echo ""
    echo "Examples:"
    echo "  $0 restart frontend    Restart only the Next.js frontend"
    echo "  $0 restart backend     Restart only the Express backend"
    echo "  $0 stop convex         Stop only the Convex Docker stack"
    echo "  $0 start               Start everything"
    echo "  $0 logs frontend       Tail frontend logs"
    ;;
esac
