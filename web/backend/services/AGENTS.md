# DOX: Backend Services

## Purpose

- Own backend business logic and integrations: projects, credits, billing, deploys, credentials/secrets, storage, referrals, publish checks, static previews, provider health, and supporting services.

## Ownership

- HTTP route shape belongs in `../routes/`.
- Convex persistence contracts belong in `../../convex/`.
- Agent tool execution belongs in `../agent/tools/`.

## Local Contracts

- Secret and credential services must encrypt before persistence and must not log plaintext values.
- Concurrent first secret saves must unwrap the canonical persisted project key after `ensureProjectKey`; wipe a locally proposed key even when another save wins or persistence fails.
- Billing/credit services must be idempotent where retries are possible and must record enough context for audit/debugging.
- Subscription checkout uses the atomic Convex `upgradePlan.checkout` contract, not separate link/grant writes. Direct inference sends its usage row with the idempotent debit, not a second history mutation. Both require their Convex contracts deployed first.
- Builds use the atomic `settleBuildUsage` RPC for all model segments and one history row; images send history with their fixed debit. An unacknowledged settlement is unknown, not a zero charge: propagate the error and reconcile the idempotency receipt.
- Live build credit quotes call the internal read-only settlement calculator; do not duplicate retail markups in the UI or mutate user/account state to obtain a display estimate.
- Credit-pack versions are immutable grants. Legacy pack IDs remain webhook-readable but are not offered for new purchases; replacement packs require new Stripe prices.
- Complete OpenRouter expense (including the registry funding multiplier) may override wholesale ledger cost through the internal debit only; it must not override model-card retail credits. Usage logs retain optional cache-write tokens as well as cache reads.
- Inference usage snapshots are cumulative within an attempt; restarts and model switches create separate billing segments. Keep account/key holds until segment settlement ends, and mark unknown usage as estimated rather than inventing reported tokens.
- Inference holds must be repriced from the Convex allowance's authoritative retail card before calling any model, including fallback. Missing rates or balances fail closed; flat-priced images keep their fixed grant.
- Deploy and domain services must verify ownership before external provider actions.
- Session reads and timeline writes must fail closed when the resolved Convex session owner differs from the verified caller.
- Storage services must constrain keys/paths and avoid arbitrary filesystem exposure.
- Static publishing must retain browser modules under `src/` while excluding private project notes, secrets, and symlinks; compiled publishes stay confined to the selected output directory.
- Dependency preparation and final builds share the production Docker requirement. An unavailable or disabled sandbox must not silently run host npm unless the existing explicit `ALLOW_HOST_BUILD` override permits it.

## Work Guidance

- Keep external-provider calls isolated behind services so route tests can mock them.
- Prefer explicit result objects over throwing for expected provider states; reserve throws for programmer/configuration errors.

## Verification

- Run targeted service tests under `web/backend/tests`.
- For secrets, billing, credits, domains, deploys, or API keys, include negative-path tests for unauthorized or mismatched ownership cases.

## Child DOX Index

- No child DOX files yet.
