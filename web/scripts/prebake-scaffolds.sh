#!/usr/bin/env bash
#
# prebake-scaffolds.sh — Install node_modules inside every scaffold so
# user builds skip `npm install` entirely (feature-workspace-optimization.md §2).
#
# Rebaking on every dep change is cheap; retrying on deploy is free. The
# copy in projectService.js (after feature-workspace-optimization.md §3) is
# a single `cp -c` / `cp --reflink=auto` so duplicating 100 MB across users
# is a reflink, not a byte copy.
#
# Usage:
#   ./scripts/prebake-scaffolds.sh              # bake all scaffolds
#   ./scripts/prebake-scaffolds.sh scaffold-next # bake just one

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCAFFOLDS_DIR="$ROOT/scaffolding"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[0;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info() { echo -e "${BLUE}▸${NC} $*"; }
ok()   { echo -e "${GREEN}✔${NC} $*"; }
warn() { echo -e "${YELLOW}⚠${NC} $*"; }
fail() { echo -e "${RED}✖${NC} $*"; }

# Target-scaffold arg: explicit name, or default to "all".
TARGETS=()
if [ "$#" -ge 1 ]; then
  TARGETS+=("$1")
else
  for d in "$SCAFFOLDS_DIR"/scaffold-*; do
    [ -d "$d" ] || continue
    TARGETS+=("$(basename "$d")")
  done
fi

bake_one() {
  local name="$1"
  local dir="$SCAFFOLDS_DIR/$name"

  if [ ! -d "$dir" ]; then
    fail "$name: not found at $dir"
    return 1
  fi

  if [ ! -f "$dir/package.json" ]; then
    warn "$name: no package.json — skipping (vanilla / static scaffold)"
    return 0
  fi

  info "$name: pre-baking node_modules"
  cd "$dir"

  # Clean any stale install so arch / dep drift can't hide.
  rm -rf node_modules package-lock.json pnpm-lock.yaml yarn.lock bun.lock

  # Prefer `npm ci` when a committed lockfile exists; otherwise fall back
  # to `npm install` which will materialize one. `--no-audit --no-fund`
  # keeps the install quiet and avoids network thrash.
  # `--legacy-peer-deps` matches npm v6 behavior — many scaffold templates
  # carry peer-dep mismatches that don't affect the actual build. Without
  # this, most AI-generated package.json files fail ERESOLVE.
  if [ -f "package-lock.json.bak" ]; then
    cp package-lock.json.bak package-lock.json
    npm ci --no-audit --no-fund --ignore-scripts --legacy-peer-deps
  else
    npm install --no-audit --no-fund --ignore-scripts --legacy-peer-deps
  fi

  # Post-check — fail loudly if something obvious broke.
  if [ ! -d node_modules ] || [ -z "$(ls -A node_modules 2>/dev/null)" ]; then
    fail "$name: node_modules empty after install"
    return 1
  fi

  # Report size so it's obvious when a scaffold bloats.
  local size
  size=$(du -sh node_modules 2>/dev/null | cut -f1 || echo "?")
  ok  "$name: baked (${size} node_modules)"
}

cd "$ROOT"
for t in "${TARGETS[@]}"; do
  bake_one "$t" || fail "$t: bake failed"
done

ok "prebake-scaffolds complete: ${#TARGETS[@]} scaffold(s) processed"
