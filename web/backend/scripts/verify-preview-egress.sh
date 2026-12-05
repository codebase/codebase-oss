#!/usr/bin/env bash
#
# Verify F16 preview-net egress isolation holds.
#
# Runs a throwaway container on the preview bridge and asserts:
#   1. Public HTTPS egress works   (Base mainnet RPC resolves + responds)
#   2. An internal RFC1918 host is UNREACHABLE (the isolation DROP rules are active)
#
# Needs Docker only — no root. Safe to run in CI or after any infra change.
# Exits non-zero if isolation is broken (internal reachable) or egress is dead.
#
# Override the internal canary if your topology differs:
#   PREVIEW_EGRESS_CANARY=10.0.0.5:5432 ./verify-preview-egress.sh
set -euo pipefail

NET="${PREVIEW_DOCKER_NETWORK:-preview-net}"
CANARY="${PREVIEW_EGRESS_CANARY:-10.0.0.230:3210}"   # internal Convex VM by default
IMG="curlimages/curl:latest"

fail=0

echo "› preview-net:        $NET"
echo "› internal canary:    $CANARY (must be BLOCKED)"
echo

# 1. Public egress must work (Base mainnet RPC).
pub=$(docker run --rm --network "$NET" "$IMG" -s -m 10 -X POST https://mainnet.base.org \
  -H 'content-type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' 2>/dev/null || true)
if echo "$pub" | grep -q '"result":"0x2105"'; then
  echo "✓ public egress OK   — Base mainnet RPC reachable (chain 8453)"
else
  echo "✗ public egress FAIL — Base RPC unreachable (got: ${pub:-<empty>})"
  fail=1
fi

# 2. Internal RFC1918 canary must be blocked: code=000 (no connection).
# curl prints '000' via -w on a dropped/failed connection (and exits non-zero,
# which `|| true` swallows). Empty output (e.g. docker error) is treated as blocked.
code=$(docker run --rm --network "$NET" "$IMG" -s -m 6 -o /dev/null \
  -w '%{http_code}' "http://${CANARY}/" 2>/dev/null || true)
code="${code:-000}"
if [ "$code" = "000" ]; then
  echo "✓ isolation OK       — internal $CANARY blocked"
else
  echo "✗ ISOLATION BROKEN   — internal $CANARY reachable (code=$code)"
  echo "                       Apply F16 rules: sudo systemctl start preview-net-egress.service"
  fail=1
fi

echo
[ "$fail" = 0 ] && echo "PASS: preview egress isolation holds." || echo "FAIL: see above."
exit "$fail"
