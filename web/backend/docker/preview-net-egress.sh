#!/usr/bin/env bash
# F16 preview-net egress isolation. Idempotent; re-applied after dockerd starts.
# DROP traffic from the preview-net bridge (172.21.0.0/16) to RFC1918, host
# loopback, and link-local/metadata so LLM-generated preview code cannot reach
# internal services (Convex, DBs, IMDS). Public egress (Base RPC) is preserved.
#
# INSTALL (run as root on any host that runs preview containers):
#   install -m 0755 preview-net-egress.sh /usr/local/sbin/preview-net-egress.sh
#   install -m 0644 preview-net-egress.service /etc/systemd/system/preview-net-egress.service
#   systemctl daemon-reload && systemctl enable --now preview-net-egress.service
# Verify with backend/scripts/verify-preview-egress.sh. This file is the source
# of truth — the enforcing copy lives at /usr/local/sbin and MUST match it.
set -euo pipefail
NET=172.21.0.0/16
TAG=pvnet-egress-F16

# Wait for Docker to create the DOCKER-USER chain.
for _ in $(seq 1 30); do
  iptables -S DOCKER-USER >/dev/null 2>&1 && break
  sleep 1
done

# Idempotent: bail if our tagged rules are already present.
if iptables -S DOCKER-USER 2>/dev/null | grep -q "$TAG"; then
  exit 0
fi

for dst in 169.254.0.0/16 127.0.0.0/8 192.168.0.0/16 172.16.0.0/12 10.0.0.0/8; do
  iptables -I DOCKER-USER -s "$NET" -d "$dst" -m comment --comment "$TAG" -j DROP
done
