#!/usr/bin/env bash
# Off-host shipping for Convex backups. Reads the latest local
# snapshot produced by scripts/backup-convex.sh and pushes it to a
# user-configured rclone remote. Local backups protect against
# accidental delete; this protects against disk loss.
#
# Setup once:
#   1. Install rclone (`sudo apt-get install rclone`)
#   2. Configure a remote: `rclone config` — e.g. B2, S3, R2, Wasabi
#   3. Export BACKUP_REMOTE=<remote>:<bucket-or-path>
#      e.g. BACKUP_REMOTE=b2:codebase-backups
#
# Then either run by hand or wire to a systemd timer that fires
# after backup-convex.timer.
#
# Retains: 30 days remote, 14 days local (handled by the local
# script). Adjust BACKUP_REMOTE_RETAIN_DAYS to taste.

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/home/half/backups/convex}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
RETAIN_DAYS="${BACKUP_REMOTE_RETAIN_DAYS:-30}"

if [ -z "$BACKUP_REMOTE" ]; then
  echo "[backup-offsite] BACKUP_REMOTE not set — refusing to ship without an explicit destination" >&2
  echo "[backup-offsite] Example: BACKUP_REMOTE=b2:codebase-backups bash $0" >&2
  exit 1
fi

if ! command -v rclone >/dev/null 2>&1; then
  echo "[backup-offsite] rclone not installed — sudo apt-get install rclone" >&2
  exit 1
fi

# Latest local archive
LATEST="$(ls -1t "$BACKUP_DIR"/db-*.sqlite3.gz 2>/dev/null | head -n 1 || true)"
if [ -z "$LATEST" ]; then
  echo "[backup-offsite] no local backups in $BACKUP_DIR — run backup-convex.sh first" >&2
  exit 1
fi

echo "[backup-offsite] $(date -u +%H:%M:%SZ) copying $(basename "$LATEST") → $BACKUP_REMOTE"
rclone copy --progress "$LATEST" "$BACKUP_REMOTE/"

# Prune remote: anything older than RETAIN_DAYS.
echo "[backup-offsite] pruning > ${RETAIN_DAYS}d on remote"
rclone delete "$BACKUP_REMOTE/" --min-age "${RETAIN_DAYS}d" --include 'db-*.sqlite3.gz' || true

echo "[backup-offsite] done"
