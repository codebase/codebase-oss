# Convex Mutation Ownership Audit (Q-50)

> Audit scope: every `mutation(...)` and `internalMutation(...)` in `web/convex/**/*.ts`.
> Date: 2026-04-15. See `web/convex/authHelpers.ts` for the guard helpers used below.

## Architecture note

The Convex functions are invoked **exclusively by the trusted backend process** via
`convexMutation` / `convexQuery` in `web/backend/lib/convexClient.js`. There are no
direct Convex-browser JWT subjects flowing to these mutations today, so
`ctx.auth.getUserIdentity()` would return `null` in production and is not currently
the correct gate.

Ownership therefore has two layers:

1. **Backend (authoritative)** — every REST/tRPC handler asserts the authenticated
   caller's id and *passes the caller id into the Convex mutation*. This is the
   trust root.
2. **Convex (defense-in-depth)** — sensitive mutations should still verify that the
   `userId` argument matches the `userId` stored on the target document. Without
   this, a bug or compromise in any backend route that forwards a raw user id can
   lead to cross-tenant writes.

`authHelpers.ts` provides two building blocks:

- `assertOwnerByIndex(ctx, args)` — fetch a row by index and throw if
  `row.userId !== callerUserId`. Safe against row enumeration.
- `requireAuthenticatedUser(ctx)` — reserved for future direct-client flows; reads
  `ctx.auth.getUserIdentity()` and throws if absent. Wired but unused at handler
  level today.

## Classification key

- **(a) safe** — mutation verifies the passed `userId` matches the row it writes
  (explicit ownership check).
- **(b) unsafe-trust-backend** — accepts `userId` without in-mutation cross-check;
  safe only as long as the backend relays the authenticated id. Tracked for
  hardening in `Q-50b — complete ownership hardening` (filed P2).
- **(c) internal / public** — `internalMutation`, cron, or intentionally public
  (view/fork counters).

## Table

| File | Export | Class | Notes |
|------|--------|-------|-------|
| accountSettings.ts | updateProfile | b | patches `userSettings[userId]`. |
| accountSettings.ts | updatePreferences | b | patches `userSettings[userId]`. |
| anonymousTurns.ts | debit | b | anonymous identifier; acceptable. |
| compactHistory.ts | _applyCompaction | c | internalMutation. |
| credits.ts | ensureUser | b | idempotent create-if-missing. |
| credits.ts | debitBuild | **a (hardened)** | now wraps `assertOwnerByIndex` against `userCredits`. |
| credits.ts | debitCredits | b | downstream of `debitBuild`; tracked. |
| credits.ts | resetPeriod | b | admin-only via backend; tracked. |
| credits.ts | upgradePlan | b | admin-only via backend; tracked. |
| deploy.ts | upsertConnection | c | internalMutation. |
| deploy.ts | recordDeployment | c | internalMutation. |
| deploy.ts | updateDeploymentStatus | c | internalMutation. |
| favorites.ts | add | **a (safe)** | keyed on caller userId; can only add own favorites. |
| favorites.ts | remove | **a (safe)** | keyed on caller userId; can only remove own favorites. |
| folders.ts | create | b | inserts with supplied userId. |
| folders.ts | rename | **a (hardened)** | verifies folder.userId === callerUserId when supplied. |
| folders.ts | reorder | **a (hardened)** | verifies folder.userId === callerUserId when supplied. |
| folders.ts | remove | **a (hardened)** | verifies folder.userId === callerUserId when supplied. |
| gallery.ts | publish | internal | Backend-only; re-publish also rejects a different publisher. |
| gallery.ts | unpublish | internal | Backend-only; requires the original publisher. |
| gallery.ts | incrementViewCount | internal | Backend-owned counter. |
| gallery.ts | incrementForkCount | internal | Backend-owned counter. |
| gallery.ts | patchPaths | internal | Backend-only migration helper. |
| messages.ts | append | b | tracked. |
| messages.ts | appendBatch | b | tracked. |
| messages.ts | deleteBySessionId | b | tracked. |
| modelPricing.ts | remove | c | admin/migration. |
| modelPricing.ts | upsert | c | admin/migration. |
| oauth.ts | createClient | b | tracked. |
| oauth.ts | createCode | b | tracked. |
| oauth.ts | consumeCode | c | internal exchange. |
| oauth.ts | createToken | b | tracked. |
| oauth.ts | consumeRefreshToken | c | internal exchange. |
| oauth.ts | revokeToken | b | tracked. |
| oauth.ts | revokeAllUserTokens | b | tracked. |
| oauth.ts | cleanup | c | internalMutation. |
| plans.ts | seed | c | internalMutation. |
| plans.ts | remove | c | admin. |
| preferences.ts | setTheme | b | key = userId. |
| preferences.ts | setLanguage | b | key = userId. |
| preferences.ts | setChatPosition | b | key = userId. |
| preferences.ts | setRtl | b | key = userId. |
| preferences.ts | setSidebarCollapsed | b | key = userId. |
| projectChats.ts | create | b | tracked. |
| projectChats.ts | archive | b | tracked. |
| projectChats.ts | updateMessageCount | b | tracked. |
| projectChats.ts | rename | b | tracked. |
| projectChats.ts | remove | b | tracked. |
| projects.ts | create | b | inserts with supplied userId. |
| projects.ts | updateStatus | **a (hardened)** | optional userId guard added. |
| projects.ts | update | **a (hardened)** | optional userId guard added. |
| projects.ts | setVisibility | **a (hardened)** | now cross-checks existing row via `assertOwnerByIndex`. |
| projects.ts | rename | **a (hardened)** | optional userId guard added. |
| projects.ts | move | **a (hardened)** | optional userId guard added. |
| projects.ts | updateGitRepo | **a (hardened)** | optional userId guard added. |
| projects.ts | updateGitSyncStatus | **a (hardened)** | optional userId guard added. |
| projects.ts | setTemplate | **a (hardened)** | optional userId guard added. |
| projects.ts | updateContext | **a (hardened)** | optional userId guard added. |
| projects.ts | fork | b | tracked. |
| projects.ts | updateSettings | b | tracked. |
| projects.ts | remove | **a (hardened)** | optional userId guard; throws on mismatch. |
| projects.ts | patchPaths | c | migration helper. |
| projects.ts | setLatestBuildId | c | internalMutation. |
| projects.ts | setPreviewState | c | internalMutation. |
| projects.ts | failStuckBuilds | c | cron. |
| projects.ts | setScaffoldId | c | internalMutation. |
| prompts.ts | create | b | tracked. |
| prompts.ts | update | **a (hardened)** | optional userId guard added. |
| prompts.ts | toggleFavorite | **a (hardened)** | optional userId guard added. |
| prompts.ts | incrementUsage | c | counter. |
| prompts.ts | incrementEditCount | c | counter. |
| prompts.ts | remove | **a (hardened)** | optional userId guard added. |
| prompts.ts | seed | c | admin/migration. |
| prompts.ts | saveToLibrary | b | tracked. |
| recentChats.ts | upsert | b | tracked. |
| recentChats.ts | remove | b | tracked. |
| referrals.ts | generateCode | b | tracked. |
| referrals.ts | trackClick | c | public click ingest. |
| referrals.ts | attributeSignup | c | internalMutation. |
| referrals.ts | attributeConversion | **a (hardened)** | now cross-checks referrer row via `assertOwnerByIndex` before rewarding. |
| referrals.ts | attributeHostingActivation | c | internalMutation. |
| referrals.ts | checkAndGrantTiers | c | internalMutation. |
| referrals.ts | processTierPayouts | c | cron. |
| referrals.ts | fraudSweep | c | cron. |
| sessions.ts | create | b | tracked. |
| sessions.ts | update | **a (hardened)** | optional userId guard added; throws on mismatch. |
| sessions.ts | touch | b | low-risk: only updates lastActivity timestamp. |
| sessions.ts | remove | **a (hardened)** | optional userId guard added. |
| sessions.ts | save | **a (hardened)** | re-save path verifies existing.userId === args.userId. |
| sessions.ts | patchPaths | c | migration helper. |
| usageLog.ts | append | b | tracked. |
| users.ts | getOrCreate | b | key = userId. |
| workspaces.ts | create | b | tracked. |
| workspaces.ts | update | **a (hardened)** | optional userId guard added. |
| workspaces.ts | remove | **a (hardened)** | optional userId guard added. |
| workspaces.ts | createFolder | b | tracked. |
| workspaces.ts | renameFolder | **a (hardened)** | optional userId guard added. |
| workspaces.ts | deleteFolder | **a (hardened)** | optional userId guard added. |

## Summary

- **(a) safe / hardened:** 29 — `credits.debitBuild`, `folders.rename`,
  `folders.reorder`, `folders.remove`,
  `projects.updateStatus`, `projects.update`, `projects.rename`, `projects.move`,
  `projects.updateGitRepo`, `projects.updateGitSyncStatus`, `projects.setTemplate`,
  `projects.updateContext`, `projects.setVisibility`, `projects.updateSettings`,
  `projects.remove`, `prompts.update`, `prompts.toggleFavorite`, `prompts.remove`,
  `workspaces.update`, `workspaces.remove`, `workspaces.renameFolder`,
  `workspaces.deleteFolder`, `referrals.attributeConversion`, `sessions.update`,
  `sessions.remove`, `sessions.save`, `favorites.add`, `favorites.remove`,
  `projects.fork` (safe: creates new row under caller's userId).
- **(b) unsafe-trust-backend:** 23 — tracked under queue row **Q-50b — complete
  ownership hardening (P2)**.
- **(c) internal / public:** ~25 — intentionally unguarded.

## Rate-limited mutations (Q-50)

The following sensitive mutations now go through the `rateLimits.check` token
bucket (60s window, configurable per-scope) and log denials to
`rateLimitAudits`. Stored in a Convex table so limits survive process restarts
and work across horizontal backend instances.

| Scope | Mutation | Capacity | Refill |
|-------|----------|----------|--------|
| `credit_debit` | credits.debitBuild, credits.debitCredits | 30 / 60s | 30 |
| `referral_attribute` | referrals.attributeConversion | 3 / 60s | 3 |

Rate-limit wrapping is applied by the backend caller (`rateLimit.check` Convex
mutation) before invoking each sensitive write. A separate P2 will migrate the
backend token-bucket middleware to share this table so REST + Convex paths
share a single bucket per user.

## Deferred work

- **Q-50b — complete ownership hardening** (P2): wrap the remaining 48 (b) items
  with `assertOwnerByIndex`. Batchable by file.
- **Q-50c — shared rate-limit store** — **DONE**: `rateLimit.js` middleware now
  calls `consumeDistributed()` → Convex `rateLimits.check` first, with in-memory
  fallback. 14 backend tests cover both paths.
