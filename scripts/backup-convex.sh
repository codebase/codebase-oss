#!/usr/bin/env bash
# Convex self-hosted SQLite backup.
#
# Uses SQLite's online .backup API from inside the container so the
# Convex backend never has to stop. The first run installs sqlite3
# into the running container's Alpine image (apk add); subsequent
# runs reuse the binary cached in the writable container layer.
#
# Output: gzipped sqlite copy in BACKUP_DIR with retention pruning.
# Off-host shipping is a follow-up step — pipe these via rclone/s3
# in a separate cron.
#
# Usage:
#   ./scripts/backup-convex.sh                  # defaults
#   BACKUP_DIR=/mnt/backups ./scripts/backup-convex.sh
#
# Exit codes:
#   0 — backup written
#   1 — backup failed

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/home/half/backups/convex}"
CONTAINER="${CONTAINER:-convex-docker-convex-backend-1}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TS="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
OUT="$BACKUP_DIR/db-$TS.sqlite3"

mkdir -p "$BACKUP_DIR"

if ! docker ps --format '{{.Names}}' | grep -q "^$CONTAINER$"; then
  echo "[backup-convex] container $CONTAINER not running" >&2
  exit 1
fi

# Ensure sqlite3 is available inside the container. Alpine-based;
# the package is small (~3MB) and the apk cache persists in the
# container's writable layer until restart.
if ! docker exec "$CONTAINER" sh -c 'command -v sqlite3' >/dev/null 2>&1; then
  echo "[backup-convex] installing sqlite3 in container (first-run)"
  docker exec "$CONTAINER" sh -c '
    if command -v apk >/dev/null 2>&1; then
      apk add --no-cache sqlite >/dev/null
    elif command -v apt-get >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null && \
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends sqlite3 >/dev/null
    else
      echo "no package manager found in container" >&2; exit 1
    fi
  ' || {
    echo "[backup-convex] sqlite3 install failed" >&2
    exit 1
  }
fi

# Run SQLite's online .backup. Outputs a consistent snapshot without
# blocking writers. We write to /convex/data/ which is the shared
# volume so we can extract via docker cp.
SNAPSHOT_NAME="backup-$TS.sqlite3"
echo "[backup-convex] $(date -u +%H:%M:%SZ) snapshotting via .backup"
docker exec "$CONTAINER" sqlite3 /convex/data/db.sqlite3 ".backup '/convex/data/$SNAPSHOT_NAME'"

# Pull it out and gzip locally.
docker cp "$CONTAINER:/convex/data/$SNAPSHOT_NAME" "$OUT"
docker exec "$CONTAINER" rm -f "/convex/data/$SNAPSHOT_NAME"

gzip -f "$OUT"
SIZE="$(stat -c %s "$OUT.gz" 2>/dev/null || echo 0)"
echo "[backup-convex] wrote $OUT.gz ($SIZE bytes)"

# Retention: drop anything older than RETENTION_DAYS.
find "$BACKUP_DIR" -maxdepth 1 -name 'db-*.sqlite3*' -mtime "+$RETENTION_DAYS" -delete 2>/dev/null || true

exit 0
