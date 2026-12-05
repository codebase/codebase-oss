#!/usr/bin/env bash
# Provisions the restricted Docker bridge network used by buildSandbox.js.
#
# Run once per build worker.
# Re-running is safe: network creation is skipped if present; iptables rules
# are re-inserted idempotently.
#
# The build container (buildSandbox.js) attaches to this network. The rules
# below permit egress only to the public npm registry CIDRs so a malicious
# postinstall cannot phone home to an attacker-controlled host.
#
# NOTE: iptables rules require root. The docker network command does not.
# Run with: sudo ./setup-build-net.sh

set -euo pipefail

NET_NAME="${SANDBOX_NETWORK:-build-net}"
BRIDGE_SUBNET="${SANDBOX_BRIDGE_SUBNET:-172.31.0.0/24}"
BRIDGE_IF="br-${NET_NAME}"

# ─── Docker network ─────────────────────────────────────────────────────────

if docker network inspect "$NET_NAME" >/dev/null 2>&1; then
  echo "[build-net] network '$NET_NAME' already exists"
else
  echo "[build-net] creating bridge network '$NET_NAME' on $BRIDGE_SUBNET"
  docker network create \
    --driver bridge \
    --subnet "$BRIDGE_SUBNET" \
    --opt "com.docker.network.bridge.name=$BRIDGE_IF" \
    "$NET_NAME"
fi

# ─── iptables egress allowlist ──────────────────────────────────────────────
#
# Allowed egress from build containers:
#   - DNS (UDP/TCP 53) so npm can resolve registry hosts
#   - HTTPS (TCP 443) to npm registries: registry.npmjs.org, registry.yarnpkg.com
#
# Everything else from the build bridge is dropped. We use a dedicated chain
# so re-running the script cleanly replaces rules without touching unrelated
# FORWARD entries.

# Fail loudly. Exiting 0 here left the network created but unrestricted, which
# reads downstream as a working sandbox with open egress (bd code-t58w).
if [[ $EUID -ne 0 ]]; then
  echo "[build-net] ERROR: iptables rules require root and were NOT applied." >&2
  echo "[build-net] The network now exists WITHOUT an egress allowlist. Re-run with sudo." >&2
  exit 1
fi

CHAIN="BUILD-NET-EGRESS"

# Flush or create the chain
if iptables -L "$CHAIN" -n >/dev/null 2>&1; then
  iptables -F "$CHAIN"
else
  iptables -N "$CHAIN"
fi

# Allow established return traffic
iptables -A "$CHAIN" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT

# Allow DNS to the host resolver only. Unrestricted port 53 is an egress
# channel in its own right — DNS tunnelling exfiltrates fine over an allowlist
# that permits any resolver.
DNS_RESOLVER="${SANDBOX_DNS_RESOLVER:-$(ip -4 addr show "$BRIDGE_IF" | awk '/inet /{sub(/\/.*/,"",$2); print $2; exit}')}"
if [[ -z "$DNS_RESOLVER" ]]; then
  echo "[build-net] ERROR: could not determine the bridge gateway for DNS." >&2
  echo "[build-net] Set SANDBOX_DNS_RESOLVER=<ip> and re-run." >&2
  exit 1
fi
iptables -A "$CHAIN" -p udp -d "$DNS_RESOLVER" --dport 53 -j ACCEPT
iptables -A "$CHAIN" -p tcp -d "$DNS_RESOLVER" --dport 53 -j ACCEPT

# Allow HTTPS to npm registries only.
# Resolved at script-run time; re-run periodically to refresh if registry IPs change.
for host in registry.npmjs.org registry.yarnpkg.com; do
  for ip in $(getent ahostsv4 "$host" | awk '{print $1}' | sort -u); do
    iptables -A "$CHAIN" -p tcp -d "$ip" --dport 443 -j ACCEPT
  done
done

# Drop everything else from the build bridge
iptables -A "$CHAIN" -j REJECT --reject-with icmp-admin-prohibited

# Hook the chain into DOCKER-USER, not FORWARD. dockerd re-inserts its own
# rules at the top of FORWARD on every daemon restart, so a FORWARD hook stops
# being consulted without anything failing visibly. DOCKER-USER is the chain
# Docker guarantees it will not reorder. (preview-net-egress.sh does the same.)
for _ in $(seq 1 30); do
  iptables -S DOCKER-USER >/dev/null 2>&1 && break
  sleep 1
done
if ! iptables -S DOCKER-USER >/dev/null 2>&1; then
  echo "[build-net] ERROR: DOCKER-USER chain absent — is dockerd running?" >&2
  exit 1
fi

HOOK_RULE=(-i "$BRIDGE_IF" -j "$CHAIN")
if ! iptables -C DOCKER-USER "${HOOK_RULE[@]}" 2>/dev/null; then
  iptables -I DOCKER-USER 1 "${HOOK_RULE[@]}"
fi

# Remove a hook left in FORWARD by an earlier version of this script, so the
# only enforcement path is the one we just verified.
while iptables -C FORWARD "${HOOK_RULE[@]}" 2>/dev/null; do
  iptables -D FORWARD "${HOOK_RULE[@]}"
done

# The backend must verify these root-owned rules before running model-generated
# shell commands. Grant the sudo caller read-only access to exactly the two
# queries used by agentShellSandbox.js; no iptables mutation is permitted.
RUNTIME_USER="${SANDBOX_RUNTIME_USER:-${SUDO_USER:-}}"
if [[ -n "$RUNTIME_USER" && "$RUNTIME_USER" != "root" ]] && id "$RUNTIME_USER" >/dev/null 2>&1; then
  if [[ ! "$RUNTIME_USER" =~ ^[a-z_][a-z0-9_-]*[$]?$ ]]; then
    echo "[build-net] ERROR: invalid runtime user '$RUNTIME_USER'" >&2
    exit 1
  fi
  IPTABLES_BIN="$(command -v iptables)"
  SUDOERS_FILE="/etc/sudoers.d/codebase-sandbox-egress-${RUNTIME_USER}"
  printf '%s ALL=(root) NOPASSWD: %s -S %s, %s -S DOCKER-USER\n' \
    "$RUNTIME_USER" "$IPTABLES_BIN" "$CHAIN" "$IPTABLES_BIN" > "$SUDOERS_FILE"
  chmod 0440 "$SUDOERS_FILE"
  if ! visudo -cf "$SUDOERS_FILE" >/dev/null; then
    rm -f "$SUDOERS_FILE"
    echo "[build-net] ERROR: generated sudoers rule failed validation" >&2
    exit 1
  fi
fi

echo "[build-net] iptables egress allowlist applied on $BRIDGE_IF (DNS: $DNS_RESOLVER)"
