# Convex SQLite backup

`backup-convex.sh` snapshots the self-hosted Convex SQLite DB using
SQLite's online `.backup` API, gzips the output, and prunes anything
older than `RETENTION_DAYS` (default 14).

## One-time setup

```sh
# Enable user-systemd to run after logout
sudo loginctl enable-linger half

# Install the timer + service (already in ~/.config/systemd/user/)
systemctl --user daemon-reload
systemctl --user enable --now codebase-convex-backup.timer

# Verify
systemctl --user list-timers codebase-convex-backup.timer
```

## Manual run

```sh
bash scripts/backup-convex.sh
# → /home/half/backups/convex/db-<ISO-UTC>.sqlite3.gz
```

Override defaults via env:

```sh
BACKUP_DIR=/mnt/backups RETENTION_DAYS=30 bash scripts/backup-convex.sh
```

## Restore

```sh
gunzip -k /home/half/backups/convex/db-2026-05-11T02-12-02Z.sqlite3.gz
docker compose -f web/convex-docker/docker-compose.yml stop convex-backend
docker cp db-2026-05-11T02-12-02Z.sqlite3 \
  convex-docker-convex-backend-1:/convex/data/db.sqlite3
docker compose -f web/convex-docker/docker-compose.yml start convex-backend
```

## Off-host shipping (TODO)

Local backups are on the same disk as the DB — useful against
accidental deletes, useless against disk failure. Add a follow-up
cron that pushes the latest file off-host:

```sh
# Example: rclone to a configured cloud remote
RCLONE_REMOTE=b2:codebase-backups
rclone copy /home/half/backups/convex "$RCLONE_REMOTE" --include 'db-*.gz' --max-age 24h
```

## Implementation notes

- Online `.backup` produces a consistent snapshot without stopping
  the writer. Plain `cp` of `db.sqlite3` alone is unsafe (WAL files
  hold uncommitted state).
- First run installs `sqlite3` in the running Convex container
  (Ubuntu-based image, ~10 seconds for `apt-get install`). The
  binary persists in the writable container layer until the
  container is recreated, at which point the next backup re-installs.
- Backup runs every 6 hours with a randomized 10-minute jitter so
  multiple boxes on the same schedule don't collide.
