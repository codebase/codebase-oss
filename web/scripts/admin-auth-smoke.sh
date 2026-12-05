#!/usr/bin/env bash
# Assert every /admin operator entry point rejects an unauthenticated caller
# on a REAL deployment.
#
# Why this exists alongside the convex-test suite: those tests run against an
# in-memory harness, so they prove the handler logic. This proves the gate
# survives deployment — and specifically that the Convex **admin key**, the
# highest privilege available to a deploy, still cannot read operator data.
# The admin key authorizes deployment operations, not user identity; if that
# ever stops being true, this script is what notices.
#
# Usage (from web/):
#   ./scripts/admin-auth-smoke.sh
# Reads CONVEX_SELF_HOSTED_{URL,ADMIN_KEY} from the environment, falling back
# to .env.local. Exits non-zero on the first entry point that is not gated.
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

if [[ -z "${CONVEX_SELF_HOSTED_URL:-}" && -f .env.local ]]; then
  CONVEX_SELF_HOSTED_URL=$(grep -oE '^CONVEX_SELF_HOSTED_URL=.*' .env.local | cut -d= -f2-)
  CONVEX_SELF_HOSTED_ADMIN_KEY=$(grep -oE '^CONVEX_SELF_HOSTED_ADMIN_KEY=.*' .env.local | cut -d= -f2-)
  export CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY
fi

if [[ -z "${CONVEX_SELF_HOSTED_URL:-}" ]]; then
  echo "no CONVEX_SELF_HOSTED_URL — set it or run from a checkout with .env.local" >&2
  exit 2
fi

# Read-only entry points. Mutations are deliberately excluded: this script runs
# against a live deployment, and a smoke test that has to be trusted not to
# write is a worse design than one that cannot.
QUERIES=(
  "admin/privacy:queue" "admin/privacy:stats"
  "admin/referrals:overview" "admin/referrals:config"
  "admin/referrals:fraudQueue" "admin/referrals:rewards"
  "admin/moderation:publishedQueue" "admin/moderation:publicPrompts"
  "admin/moderation:outboxHealth"
  "admin/access:apiKeys" "admin/access:oauthClients" "admin/access:shareTokens"
  "admin/sessions:recent"
  "admin/billing:webhookHealth" "admin/billing:topups"
  "admin/delivery:domains" "admin/delivery:deployments"
  "admin/secrets:vault" "admin/secrets:projectSecrets" "admin/secrets:credentialAudit"
  "admin/opsQueue:summary"
  "admin/audit:targetTypes"
  "admin/invites:waitlist"
)

pass=0
fail=0
for fn in "${QUERIES[@]}"; do
  raw=$(./node_modules/.bin/convex run "$fn" '{}' 2>&1)
  # An unauthenticated caller must be refused identity, not merely filtered.
  if grep -q "UnauthenticatedError: Unauthenticated" <<<"$raw"; then
    pass=$((pass + 1))
  else
    fail=$((fail + 1))
    echo "FAIL — not auth-gated: $fn"
    grep -E "Uncaught|Error:" <<<"$raw" | head -2
    # A function that RETURNS data here is the serious case: it means operator
    # data is readable without a user identity.
    if ! grep -qi "error" <<<"$raw"; then
      echo "  ^ returned successfully without an identity — operator data is exposed"
    fi
  fi
done

echo "---"
echo "auth-gated: $pass    not gated: $fail"
[[ $fail -eq 0 ]] || exit 1
