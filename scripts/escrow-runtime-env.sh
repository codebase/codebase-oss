#!/usr/bin/env bash
# Escrow the production runtime env — above all SECRETS_MASTER_KEK — so a
# clean-host restore can decrypt project secrets (launch T1.5).
#
# Every project's environment variables are envelope-encrypted under a key
# that lives ONLY in /etc/codebase/runtime.env. A perfect database backup
# restored onto a fresh host is worthless without it. This wraps that file
# with a passphrase that is kept somewhere the backups are not (a password
# manager, a sealed envelope) and places the result next to the backups so
# backup-all.sh ships it off-host.
#
# Usage:
#   ESCROW_PASSPHRASE='…' scripts/escrow-runtime-env.sh            # write
#   ESCROW_PASSPHRASE='…' scripts/escrow-runtime-env.sh --decrypt  # print to stdout
#
# Environment:
#   RUNTIME_ENV   source file        (default /etc/codebase/runtime.env)
#   ESCROW_FILE   destination        (default $BACKUP_DIR/escrow/runtime.env.enc)
#   BACKUP_DIR    (default /home/half/backups)
set -euo pipefail

RUNTIME_ENV="${RUNTIME_ENV:-/etc/codebase/runtime.env}"
BACKUP_DIR="${BACKUP_DIR:-/home/half/backups}"
ESCROW_FILE="${ESCROW_FILE:-$BACKUP_DIR/escrow/runtime.env.enc}"

[ -n "${ESCROW_PASSPHRASE:-}" ] || { echo "ESCROW_PASSPHRASE is required (store it OUTSIDE the backup location)" >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo "openssl not installed" >&2; exit 1; }

if [ "${1:-}" = "--decrypt" ]; then
  [ -s "$ESCROW_FILE" ] || { echo "no escrow at $ESCROW_FILE" >&2; exit 1; }
  exec openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:ESCROW_PASSPHRASE -in "$ESCROW_FILE"
fi

[ -s "$RUNTIME_ENV" ] || { echo "runtime env not found at $RUNTIME_ENV" >&2; exit 1; }
grep -q '^SECRETS_MASTER_KEK=' "$RUNTIME_ENV" || echo "warning: $RUNTIME_ENV has no SECRETS_MASTER_KEK line" >&2

mkdir -p "$(dirname "$ESCROW_FILE")"
umask 077
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:ESCROW_PASSPHRASE -in "$RUNTIME_ENV" -out "$ESCROW_FILE"
# Prove it round-trips before declaring success.
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:ESCROW_PASSPHRASE -in "$ESCROW_FILE" | cmp -s - "$RUNTIME_ENV" \
  || { echo "escrow did not round-trip" >&2; rm -f "$ESCROW_FILE"; exit 1; }
echo "escrowed $RUNTIME_ENV → $ESCROW_FILE ($(date -u +%Y-%m-%dT%H:%M:%SZ)). Keep ESCROW_PASSPHRASE somewhere the backups are not."
