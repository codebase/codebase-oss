#!/usr/bin/env bash
# Full-stack backup for the Codebase host (launch T1.5).
#
# Before this, only the primary Convex database was backed up. Everything a
# customer actually paid for — their project source — plus TrailBase and
# Redis lived on Docker volumes with no copy anywhere. This script snapshots all of them into BACKUP_DIR, ships
# them off-host when BACKUP_REMOTE is set, and can prove the snapshots restore.
#
# Usage (host, as the service user; wire to a nightly systemd timer or cron):
#   scripts/backup-all.sh                 # snapshot every volume
#   scripts/backup-all.sh --verify        # snapshot, then run the restore drill
#   scripts/backup-all.sh --verify-only   # drill against the latest snapshots
#
# Environment:
#   BACKUP_DIR            where snapshots land          (default /home/half/backups)
#   BACKUP_REMOTE         rclone remote, e.g. b2:codebase-backups (unset = local only)
#   RETENTION_DAYS        local retention                (default 14)
#   BACKUP_REMOTE_RETAIN_DAYS  remote retention          (default 30)
#   VOLUMES               space-separated docker volumes (default: see below)
#   CONVEX_CONTAINER      container name for the SQLite .backup path
#   ESCROW_FILE           encrypted runtime env produced by scripts/escrow-runtime-env.sh
#   PROJECTS_DIR          host directory the PM2 backend writes projects to
#                         (default: GENERATED_PROJECTS_DIR from the env or
#                         web/.env.local, else web/backend/generated-projects)
#   DISCORD_ALERTS_WEBHOOK_URL  posted to on any non-zero exit (env or web/.env.local)
#
# Exit codes: 0 all steps ok · 1 a backup step failed · 2 the drill failed
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/home/half/backups}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
REMOTE_RETAIN_DAYS="${BACKUP_REMOTE_RETAIN_DAYS:-30}"
VOLUMES="${VOLUMES:-convex-docker_generated_projects convex-docker_trailbase_data convex-docker_redis_data}"
CONVEX_CONTAINER="${CONVEX_CONTAINER:-convex-docker-convex-backend-1}"
ESCROW_FILE="${ESCROW_FILE:-$BACKUP_DIR/escrow/runtime.env.enc}"
TS="$(date -u +%Y-%m-%dT%H-%M-%SZ)"

MODE=backup
VERIFY=false
for arg in "$@"; do
  case "$arg" in
    --verify) VERIFY=true ;;
    --verify-only) MODE=verify-only; VERIFY=true ;;
    -h|--help) sed -n '2,29p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg" >&2; exit 1 ;;
  esac
done

say()  { printf '[backup-all] %s %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
fail() { say "FAILED: $*" >&2; exit 1; }

# The backend reads web/.env.local then web/backend/.env.local (later wins);
# cron/systemd runs this without that environment, so read the same files.
WEB_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/web"
env_file_val() {
  local key="$1" val="" f line
  for f in "$WEB_DIR/.env.local" "$WEB_DIR/backend/.env.local"; do
    [ -f "$f" ] || continue
    line="$(grep -E "^${key}=" "$f" 2>/dev/null | tail -n 1 || true)"
    [ -n "$line" ] && val="${line#*=}"
  done
  val="${val%\"}"; val="${val#\"}"; val="${val%\'}"; val="${val#\'}"
  printf '%s' "$val"
}

# Unset reads web/.env.local; an explicitly empty value disables the alert.
ALERT_WEBHOOK="${DISCORD_ALERTS_WEBHOOK_URL-$(env_file_val DISCORD_ALERTS_WEBHOOK_URL)}"
FAILED_STEPS=""
note_failure() { FAILED_STEPS="${FAILED_STEPS:+$FAILED_STEPS, }$1"; }

# A backup that fails silently is worse than none: page the ops channel on
# any non-zero exit, including set -e aborts and a failed restore drill.
alert_on_failure() {
  local status=$?
  [ "$status" -eq 0 ] && return 0
  if [ -n "$ALERT_WEBHOOK" ] && command -v curl >/dev/null 2>&1; then
    local host msg
    host="$(hostname 2>/dev/null || echo host)"
    msg=":rotating_light: backup-all.sh failed on ${host} (exit ${status}, mode ${MODE}). Failed: ${FAILED_STEPS:-see journal}. Snapshots: ${BACKUP_DIR}"
    msg="$(printf '%s' "$msg" | tr -d '"\\' | tr '\n' ' ')"
    curl -fsS -m 10 -H 'Content-Type: application/json' \
      -d "{\"content\":\"${msg}\"}" "$ALERT_WEBHOOK" >/dev/null 2>&1 \
      || say "could not post failure alert to Discord" >&2
  else
    say "DISCORD_ALERTS_WEBHOOK_URL not set — failure was not alerted" >&2
  fi
  return "$status"
}
trap alert_on_failure EXIT

# Where the PM2 backend actually writes customer projects. The docker volume
# above is only used by the containerized stack; on the PM2 host the source
# lives on the host filesystem (web/backend/lib/projectPaths.js).
resolve_projects_dir() {
  local configured="${PROJECTS_DIR:-${GENERATED_PROJECTS_DIR:-$(env_file_val GENERATED_PROJECTS_DIR)}}"
  [ -z "$configured" ] && configured="generated-projects"
  case "$configured" in
    /*) printf '%s' "$configured" ;;
    *) printf '%s' "$WEB_DIR/backend/${configured#./}" ;;
  esac
}
PROJECTS_DIR="$(resolve_projects_dir)"
HOST_PROJECTS_LABEL="host_generated_projects"

FAILURES=0
mkdir -p "$BACKUP_DIR/volumes" "$BACKUP_DIR/convex"

# ─── Volumes: tar from a throwaway container, read-only mount ────────────
snapshot_volume() {
  local vol="$1"
  local out="$BACKUP_DIR/volumes/$vol-$TS.tar.gz"
  if ! docker volume inspect "$vol" >/dev/null 2>&1; then
    say "skip $vol (volume not present)"
    return 0
  fi
  say "snapshotting volume $vol"
  # node_modules and framework builds are regenerable and dominate the size;
  # the customer's source is what must survive. See docs/runbooks/disk-retention.md.
  if docker run --rm \
      -v "$vol:/src:ro" -v "$BACKUP_DIR/volumes:/out" \
      alpine:3.20 sh -c "tar czf /out/$(basename "$out") -C /src \
        --exclude='./*/*/node_modules' --exclude='./*/*/.next' --exclude='./*/*/dist' \
        --exclude='./*/*/.turbo' --exclude='./*/*/.cache' . "; then
    say "wrote $(basename "$out") ($(du -h "$out" | cut -f1))"
  else
    say "volume $vol snapshot FAILED" >&2
    FAILURES=$((FAILURES + 1)); note_failure "volume $vol"
  fi
}

# ─── Host projects directory (PM2 backend) ───────────────────────────────
snapshot_host_projects() {
  local dir="$PROJECTS_DIR"
  local out="$BACKUP_DIR/volumes/$HOST_PROJECTS_LABEL-$TS.tar.gz"
  if [ ! -d "$dir" ]; then
    say "skip $HOST_PROJECTS_LABEL ($dir not present)"
    return 0
  fi
  say "snapshotting host projects $dir"
  local status=0
  tar czf "$out" -C "$dir" \
    --exclude='./*/*/node_modules' --exclude='./*/*/.next' --exclude='./*/*/dist' \
    --exclude='./*/*/.turbo' --exclude='./*/*/.cache' . || status=$?
  # GNU tar exits 1 when a file changed while being read; the directory is
  # live, so that is expected and the archive is still valid.
  if [ "$status" -eq 1 ] && tar --version 2>/dev/null | grep -q 'GNU tar'; then status=0; fi
  if [ "$status" -eq 0 ]; then
    say "wrote $(basename "$out") ($(du -h "$out" | cut -f1))"
  else
    say "host projects snapshot FAILED (tar exit $status)" >&2
    FAILURES=$((FAILURES + 1)); note_failure "host projects"
  fi
}

# ─── Convex instances: SQLite online .backup via the existing script ─────
snapshot_convex() {
  local label="$1" container="$2" dir="$3"
  if ! docker ps --format '{{.Names}}' | grep -qx "$container"; then
    say "skip $label (container $container not running)"
    return 0
  fi
  say "snapshotting $label via sqlite .backup"
  if CONTAINER="$container" BACKUP_DIR="$dir" RETENTION_DAYS="$RETENTION_DAYS" \
      bash "$SCRIPT_DIR/backup-convex.sh"; then
    say "$label snapshot ok"
  else
    say "$label snapshot FAILED" >&2
    FAILURES=$((FAILURES + 1)); note_failure "$label"
  fi
}

if [ "$MODE" = backup ]; then
  for vol in $VOLUMES; do snapshot_volume "$vol"; done
  snapshot_host_projects
  snapshot_convex "convex" "$CONVEX_CONTAINER" "$BACKUP_DIR/convex"

  # A restored database is useless without the key that unwraps project
  # secrets. Escrow is a separate, deliberate step (scripts/escrow-runtime-env.sh);
  # this only refuses to let its absence go unnoticed.
  if [ ! -s "$ESCROW_FILE" ]; then
    say "WARNING: no KEK escrow at $ESCROW_FILE — run scripts/escrow-runtime-env.sh; a clean restore cannot decrypt project secrets without it" >&2
  elif [ -n "$(find "$ESCROW_FILE" -mtime +30 2>/dev/null)" ]; then
    say "WARNING: KEK escrow is older than 30 days — re-run scripts/escrow-runtime-env.sh if runtime.env changed" >&2
  fi

  say "pruning local snapshots older than ${RETENTION_DAYS}d"
  find "$BACKUP_DIR/volumes" -name '*.tar.gz' -mtime "+$RETENTION_DAYS" -delete 2>/dev/null || true

  if [ -n "$BACKUP_REMOTE" ]; then
    command -v rclone >/dev/null 2>&1 || fail "BACKUP_REMOTE set but rclone is not installed"
    say "shipping to $BACKUP_REMOTE"
    rclone copy "$BACKUP_DIR/volumes" "$BACKUP_REMOTE/volumes" --include "*-$TS.tar.gz" || { FAILURES=$((FAILURES + 1)); note_failure "offsite copy"; }
    for sub in convex; do
      latest="$(ls -1t "$BACKUP_DIR/$sub"/db-*.sqlite3.gz 2>/dev/null | head -n 1 || true)"
      [ -n "$latest" ] && { rclone copy "$latest" "$BACKUP_REMOTE/$sub/" || FAILURES=$((FAILURES + 1)); }
    done
    [ -s "$ESCROW_FILE" ] && { rclone copy "$ESCROW_FILE" "$BACKUP_REMOTE/escrow/" || FAILURES=$((FAILURES + 1)); }
    rclone delete "$BACKUP_REMOTE/volumes" --min-age "${REMOTE_RETAIN_DAYS}d" || true
  else
    say "BACKUP_REMOTE not set — snapshots are LOCAL ONLY (disk loss loses them)" >&2
  fi
fi

# ─── Restore drill: prove the latest snapshots actually restore ─────────
if [ "$VERIFY" = true ]; then
  DRILL_DIR="$(mktemp -d "${TMPDIR:-/tmp}/codebase-drill.XXXXXX")"
  DRILL_LOG="$BACKUP_DIR/drills.log"
  DRILL_FAIL=0
  say "restore drill in $DRILL_DIR"
  for vol in $VOLUMES $HOST_PROJECTS_LABEL; do
    latest="$(ls -1t "$BACKUP_DIR/volumes/$vol"-*.tar.gz 2>/dev/null | head -n 1 || true)"
    if [ -z "$latest" ]; then say "drill: no snapshot for $vol"; continue; fi
    mkdir -p "$DRILL_DIR/$vol"
    if tar xzf "$latest" -C "$DRILL_DIR/$vol"; then
      entries="$(find "$DRILL_DIR/$vol" -mindepth 1 -maxdepth 2 -type d | wc -l | tr -d ' ')"
      say "drill: $vol restored from $(basename "$latest") — $entries top-level entries"
    else
      say "drill: $vol FAILED to extract $(basename "$latest")" >&2
      DRILL_FAIL=$((DRILL_FAIL + 1)); note_failure "drill $vol"
    fi
  done
  for sub in convex; do
    latest="$(ls -1t "$BACKUP_DIR/$sub"/db-*.sqlite3.gz 2>/dev/null | head -n 1 || true)"
    if [ -z "$latest" ]; then say "drill: no snapshot for $sub"; continue; fi
    if gunzip -c "$latest" > "$DRILL_DIR/$sub.sqlite3"; then
      if command -v sqlite3 >/dev/null 2>&1; then
        result="$(sqlite3 "$DRILL_DIR/$sub.sqlite3" 'PRAGMA integrity_check;' 2>&1 | head -n 1)"
        if [ "$result" = "ok" ]; then say "drill: $sub integrity ok"; else say "drill: $sub integrity FAILED: $result" >&2; DRILL_FAIL=$((DRILL_FAIL + 1)); fi
      else
        say "drill: $sub decompressed ($(du -h "$DRILL_DIR/$sub.sqlite3" | cut -f1)); sqlite3 not installed, integrity not checked"
      fi
    else
      say "drill: $sub FAILED to decompress $(basename "$latest")" >&2
      DRILL_FAIL=$((DRILL_FAIL + 1))
    fi
  done
  rm -rf "$DRILL_DIR"
  printf '%s drill %s volumes=%s\n' "$TS" "$([ "$DRILL_FAIL" -eq 0 ] && echo PASS || echo FAIL)" "$VOLUMES" >> "$DRILL_LOG"
  say "drill $([ "$DRILL_FAIL" -eq 0 ] && echo PASSED || echo FAILED) — recorded in $DRILL_LOG"
  [ "$DRILL_FAIL" -eq 0 ] || exit 2
fi

if [ "$FAILURES" -gt 0 ]; then
  say "$FAILURES step(s) failed" >&2
  exit 1
fi
say "done"
