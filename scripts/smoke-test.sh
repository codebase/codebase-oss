#!/bin/bash
# scripts/smoke-test.sh
# Post-deploy verification that critical paths work.
# Usage: ./scripts/smoke-test.sh [BASE_URL]
set -e

BASE_URL="${1:-https://codebase.design}"
PASS=0
FAIL=0

echo "=== Smoke Tests ==="
echo "Target: $BASE_URL"
echo ""

smoke() {
  local label="$1"
  local result="$2"
  if [ "$result" = "ok" ]; then
    echo "  ✅ $label"
    PASS=$((PASS + 1))
  else
    echo "  ❌ $label — $result"
    FAIL=$((FAIL + 1))
  fi
}

# 1. Health check
STATUS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/api/health" 2>/dev/null || true)
if [ "$STATUS" = "200" ]; then smoke "Health check" "ok"; else smoke "Health check" "HTTP $STATUS"; fi

# 2. Models endpoint
MODELS=$(curl -s "$BASE_URL/api/models" 2>/dev/null | python3 -c "import sys,json; print(len(json.loads(sys.stdin.read()).get('models',[])))" 2>/dev/null || echo "0")
if [ "$MODELS" -gt 0 ] 2>/dev/null; then smoke "Models endpoint ($MODELS models)" "ok"; else smoke "Models endpoint" "got $MODELS models"; fi

# 3. Frontend loads
STATUS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL" 2>/dev/null || true)
if [ "$STATUS" = "200" ]; then smoke "Frontend loads" "ok"; else smoke "Frontend loads" "HTTP $STATUS"; fi

# Owned public trust and distribution routes. These remain same-origin until
# their dedicated edge hostnames are provisioned, so launch navigation never
# sends users to an unresolved DNS name.
for PUBLIC_ASSET in \
  "/docs|Documentation|500" \
  "/status|Status|500" \
  "/downloads/codebase-chat-extension-v0.1.0.zip|Chrome extension|10000" \
  "/install.sh|Shell installer|100" \
  "/install.ps1|PowerShell installer|100"; do
  IFS='|' read -r PUBLIC_PATH PUBLIC_LABEL MIN_BYTES <<< "$PUBLIC_ASSET"
  PUBLIC_FILE=$(mktemp)
  STATUS=$(curl -sS --max-time 15 -L -o "$PUBLIC_FILE" -w "%{http_code}" \
    "$BASE_URL$PUBLIC_PATH" 2>/dev/null || true)
  PUBLIC_BYTES=$(wc -c < "$PUBLIC_FILE" | tr -d ' ')
  rm -f "$PUBLIC_FILE"
  if [ "$STATUS" = "200" ] && [ "$PUBLIC_BYTES" -gt "$MIN_BYTES" ] 2>/dev/null; then
    smoke "$PUBLIC_LABEL" "ok"
  else
    smoke "$PUBLIC_LABEL" "HTTP ${STATUS:-000}, ${PUBLIC_BYTES:-0} bytes"
  fi
done

# 4. Gallery tRPC endpoint
GALLERY=$(curl -s "$BASE_URL/api/trpc/gallery.list?input=%7B%22limit%22%3A1%7D" 2>/dev/null | python3 -c "import sys,json; data=json.loads(sys.stdin.read()).get('result',{}).get('data',{}); print('ok' if isinstance(data.get('projects'),list) else 'invalid')" 2>/dev/null || echo "invalid")
if [ "$GALLERY" = "ok" ]; then smoke "Gallery endpoint" "ok"; else smoke "Gallery endpoint" "invalid response"; fi

# Metadata without snapshot files produced a gallery that looked populated but
# rendered five 404s. Pin the first-party launch inventory to real content.
CURATED_GALLERY_IDS=(
  showcase-analytics-dashboard
  showcase-color-palette
  showcase-pixel-runner
  showcase-flowsync
  showcase-creative-portfolio
)
for PROJECT_ID in "${CURATED_GALLERY_IDS[@]}"; do
  PREVIEW_FILE=$(mktemp)
  STATUS=$(curl -sS --max-time 15 -o "$PREVIEW_FILE" -w "%{http_code}" \
    "$BASE_URL/api/gallery-preview/$PROJECT_ID/index.html" 2>/dev/null || true)
  PREVIEW_BYTES=$(wc -c < "$PREVIEW_FILE" | tr -d ' ')
  rm -f "$PREVIEW_FILE"
  if [ "$STATUS" = "200" ] && [ "$PREVIEW_BYTES" -gt 100 ] 2>/dev/null; then
    smoke "Gallery preview $PROJECT_ID" "ok"
  else
    smoke "Gallery preview $PROJECT_ID" "HTTP ${STATUS:-000}, ${PREVIEW_BYTES:-0} bytes"
  fi
done

# 5. WebSocket handshake
# A partial Upgrade request is routed as ordinary HTTP and can return a false
# 404. Send the RFC 6455 version/key headers and assert the actual 101 response.
WS_HEADERS=$(curl --http1.1 --max-time 3 -sS -D - -o /dev/null \
  -H "Connection: Upgrade" \
  -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" \
  -H "Sec-WebSocket-Key: SGVsbG9Db2RlYmFzZTEyMw==" \
  "$BASE_URL/api/ws" 2>/dev/null || true)
WS_STATUS=$(printf '%s\n' "$WS_HEADERS" | awk 'NR == 1 { print $2 }')
if [ "$WS_STATUS" = "101" ]; then smoke "WebSocket reachable" "ok"; else smoke "WebSocket reachable" "HTTP ${WS_STATUS:-000}"; fi

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="

if [ "$FAIL" -eq 0 ]; then
  exit 0
else
  exit 1
fi
