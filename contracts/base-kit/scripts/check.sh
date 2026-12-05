#!/usr/bin/env bash
# Local quality gate for contracts/base-kit (there is no paid CI; run this
# before merging). Fails on the first red step.
#
#   contracts/base-kit/scripts/check.sh            # full gate
#   UPDATE_SNAPSHOT=1 contracts/base-kit/scripts/check.sh   # also refresh .gas-snapshot
#
# Steps: forge fmt --check, forge build (warnings are errors), forge test,
# forge snapshot --check against .gas-snapshot (the committed per-test gas
# baseline; refresh it with `forge snapshot` when a gas change is intended),
# and node scripts/export-abi.mjs --check so client/abi never drifts from out/.
set -euo pipefail

cd "$(dirname "$0")/.."

FORGE="${FORGE:-forge}"
if ! command -v "$FORGE" >/dev/null 2>&1 && [ -x "$HOME/.foundry/bin/forge" ]; then
  FORGE="$HOME/.foundry/bin/forge"
fi
NODE="${NODE:-node}"

step() { printf '\n==> %s\n' "$*"; }

if [ ! -f lib/forge-std/src/Test.sol ] || [ ! -f lib/openzeppelin-contracts/contracts/utils/ReentrancyGuardTransient.sol ]; then
  step "submodules missing; initialising"
  git submodule update --init --recursive -- lib/forge-std lib/openzeppelin-contracts
fi

step "forge fmt --check"
"$FORGE" fmt --check

step "forge build --deny warnings"
"$FORGE" build --deny warnings

step "forge test"
"$FORGE" test

if [ "${UPDATE_SNAPSHOT:-0}" = "1" ]; then
  step "forge snapshot (refreshing .gas-snapshot)"
  "$FORGE" snapshot
else
  step "forge snapshot --check"
  "$FORGE" snapshot --check
fi

step "node scripts/export-abi.mjs --check"
"$NODE" scripts/export-abi.mjs --check

step "ok"
