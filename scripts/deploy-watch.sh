#!/usr/bin/env bash
set -euo pipefail

# scripts/deploy-watch.sh — one tick of the dev-deploy watcher.
#
# Modes:
#   (default)            Report-only: fetch + show unpushed/uncommitted state.
#   --push-and-deploy    Push unpushed commits, then ssh the dev box and run deploy.sh.
#
# Reads from .env.local at repo root (gitignored):
#   DEPLOY_SSH_HOST   default 10.0.0.43
#   DEPLOY_SSH_USER   default codebase
#   DEPLOY_SSH_PASS   required for --push-and-deploy
#   DEPLOY_REMOTE_DIR default /home/codebase/codebase
#   DEPLOY_BRANCH     default kaspa-dev

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

MODE="report"
case "${1:-}" in
  ""|--report) MODE="report" ;;
  --push-and-deploy) MODE="push-and-deploy" ;;
  *) echo "unknown arg: $1" >&2; exit 2 ;;
esac

if [ -f .env.local ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.local
  set +a
fi

DEPLOY_SSH_HOST="${DEPLOY_SSH_HOST:-10.0.0.43}"
DEPLOY_SSH_USER="${DEPLOY_SSH_USER:-codebase}"
DEPLOY_REMOTE_DIR="${DEPLOY_REMOTE_DIR:-/home/codebase/codebase}"
BRANCH="${DEPLOY_BRANCH:-kaspa-dev}"
LOCKFILE="/tmp/codebase-deploy-watch.lock"

cyan()  { printf '\033[0;36m%s\033[0m\n' "$*"; }
green() { printf '\033[0;32m%s\033[0m\n' "$*"; }
dim()   { printf '\033[0;90m%s\033[0m\n' "$*"; }
red()   { printf '\033[0;31m%s\033[0m\n' "$*"; }

cyan "── deploy-watch tick ($(date '+%F %T')) — mode: $MODE"

git fetch origin "$BRANCH" --quiet 2>/dev/null || dim "  (offline: git fetch failed)"

CURRENT_BRANCH=$(git symbolic-ref --short HEAD 2>/dev/null || echo "DETACHED")
UNPUSHED=$(git rev-list --count "origin/$BRANCH..HEAD" 2>/dev/null || echo 0)
UNCOMMITTED=$(git status --porcelain | wc -l | tr -d ' ')

dim "  branch:       $CURRENT_BRANCH (target: $BRANCH)"
dim "  unpushed:     $UNPUSHED commit(s)"
dim "  uncommitted:  $UNCOMMITTED file(s)"

if [ "$UNPUSHED" -gt 0 ]; then
  cyan "── Unpushed commits"
  git log --oneline "origin/$BRANCH..HEAD"
fi

if [ "$UNCOMMITTED" -gt 0 ]; then
  cyan "── Working-tree changes (atomic-commit candidates)"
  git status --short
fi

if [ "$MODE" = "report" ]; then
  echo ""
  if [ "$UNPUSHED" -gt 0 ]; then
    green "Ready: $UNPUSHED unpushed commit(s). Run with --push-and-deploy to ship."
  elif [ "$UNCOMMITTED" -gt 0 ]; then
    dim "Working-tree changes present, no atomic commits yet — operator action needed."
  else
    dim "Clean — nothing to push or commit."
  fi
  exit 0
fi

# ─── push-and-deploy ──────────────────────────────────────────────────
if [ "$UNPUSHED" -eq 0 ]; then
  dim "No unpushed commits — nothing to deploy."
  exit 0
fi

if [ "$CURRENT_BRANCH" != "$BRANCH" ]; then
  red "Refusing to push: HEAD is on '$CURRENT_BRANCH', expected '$BRANCH'."
  exit 1
fi

if [ -e "$LOCKFILE" ]; then
  red "Deploy already in progress (lockfile $LOCKFILE, $(cat "$LOCKFILE" 2>/dev/null))."
  exit 1
fi
trap 'rm -f "$LOCKFILE"' EXIT
echo "$$ $(date '+%F %T')" > "$LOCKFILE"

cyan "── Pushing $UNPUSHED commit(s) to origin/$BRANCH"
git push origin "$BRANCH"

if [ -z "${DEPLOY_SSH_PASS:-}" ]; then
  red "DEPLOY_SSH_PASS not set in .env.local — cannot trigger remote deploy"
  exit 1
fi

if ! command -v sshpass >/dev/null 2>&1; then
  red "sshpass not installed (brew install sshpass)"
  exit 1
fi

cyan "── Running deploy.sh on $DEPLOY_SSH_USER@$DEPLOY_SSH_HOST"
SSHPASS="$DEPLOY_SSH_PASS" sshpass -e ssh \
  -o StrictHostKeyChecking=accept-new \
  -o ConnectTimeout=10 \
  "$DEPLOY_SSH_USER@$DEPLOY_SSH_HOST" \
  "cd '$DEPLOY_REMOTE_DIR' && bash deploy.sh"

green "Deploy complete."
