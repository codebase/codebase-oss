#!/usr/bin/env bash
# Convex SQLite VACUUM — reclaim space and defragment the DB file.
#
# `.backup` (the cron in backup-convex.sh) produces consistent copies
# but never shrinks the source file. Over weeks of churn the live
# db.sqlite3 grows much larger than the actual rows it holds. VACUUM
# rebuilds the file into the minimum it needs.
#
# Runs ONLINE on Convex's running container — the `sqlite3` binary
# installed by the backup script is reused. SQLite acquires an
# exclusive lock for the duration of VACUUM (seconds to a few
# minutes depending on DB size), during which writes block. Convex
# tolerates this; writers retry.
#
# Schedule weekly via systemd timer.

set -euo pipefail

CONTAINER="${CONTAINER:-convex-docker-convex-backend-1}"

if ! docker ps --format '{{.Names}}' | grep -q "^$CONTAINER$"; then
  echo "[vacuum-convex] container $CONTAINER not running" >&2
  exit 1
fi

if ! docker exec "$CONTAINER" sh -c 'command -v sqlite3' >/dev/null 2>&1; then
  echo "[vacuum-convex] installing sqlite3 in container"
  docker exec "$CONTAINER" sh -c '
    if command -v apk >/dev/null 2>&1; then apk add --no-cache sqlite >/dev/null
    elif command -v apt-get >/dev/null 2>&1; then
      DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null && \
      DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends sqlite3 >/dev/null
    else echo "no package manager" >&2; exit 1
    fi
  '
fi

PRE_SIZE_BYTES="$(docker exec "$CONTAINER" stat -c '%s' /convex/data/db.sqlite3 2>/dev/null || echo 0)"
echo "[vacuum-convex] $(date -u +%H:%M:%SZ) starting VACUUM (pre: $PRE_SIZE_BYTES bytes)"
START_S=$(date +%s)
docker exec "$CONTAINER" sqlite3 /convex/data/db.sqlite3 'VACUUM;'
END_S=$(date +%s)
POST_SIZE_BYTES="$(docker exec "$CONTAINER" stat -c '%s' /convex/data/db.sqlite3 2>/dev/null || echo 0)"

if [ "$PRE_SIZE_BYTES" -gt 0 ]; then
  RECLAIMED=$(( PRE_SIZE_BYTES - POST_SIZE_BYTES ))
  PCT=$(( RECLAIMED * 100 / PRE_SIZE_BYTES ))
else
  RECLAIMED=0
  PCT=0
fi

echo "[vacuum-convex] done in $((END_S - START_S))s — post: $POST_SIZE_BYTES bytes, reclaimed: $RECLAIMED bytes (${PCT}%)"
