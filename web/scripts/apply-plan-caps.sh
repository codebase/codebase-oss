#!/usr/bin/env bash
#
# Apply the plan/cap alignment to the self-hosted Convex (convex01).
#
# Pushes two things that code-only edits can't reach in prod:
#   1. plans:seed            — re-seeds the plans table (Starter `activeProjectCap: -1`
#                              + "unlimited apps" tooltip).
#   2. levers:realignPlanCaps — rewrites the stored platformLevers row so the
#                              enforced caps match the advertised plans
#                              (Starter/Pro/Teams = unlimited, Builder = 25).
#                              Without this, the stored row's old values
#                              (Starter 5, Pro 40) keep winning over the code defaults.
#
# Reads CONVEX_SELF_HOSTED_URL / CONVEX_SELF_HOSTED_ADMIN_KEY from web/.env.local.
# Idempotent — safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."   # → web/

echo "→ Re-seeding plans (Indie unlimited apps + tooltip)…"
npx convex run plans:seed '{}'

echo "→ Re-seeding model pricing (Auto/d4f → ~2 credits/turn)…"
npx convex run modelPricing:seed '{}'

echo "→ Realigning enforced per-plan project caps + cooldowns to code defaults…"
npx convex run admin/levers:realignPlanCaps '{}'

echo "✓ Done. Expect: Free=1, Indie=∞, Builder=25, Pro=∞, Teams=∞; Auto ≈ 2 credits/turn."
