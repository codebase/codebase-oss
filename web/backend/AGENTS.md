# DOX: Backend

## Purpose

- Own the Express server, WebSocket build stream, tRPC server, native agent loop, provider registry, tools, services, middleware, backend tests, and backend Docker/runtime behavior.

## Ownership

- `agent/` owns LLM turn orchestration and streaming tool execution.
- `ws/` owns WebSocket message routing and session event delivery.
- `trpc/` owns typed RPC routers and schemas.
- `routes/` owns Express REST endpoints.
- `services/` owns business integrations and persistence helpers.
- `agent/tools/` owns agent tool definitions, execution, and filesystem/shell/network guardrails.
- `providers/` owns model/provider adapters and registry defaults.

## Local Contracts

- The backend is a trust boundary. Validate auth, ownership, project scope, filesystem scope, and tool permissions server-side.
- Do not expose arbitrary tool execution over public RPC/REST. Tool execution must stay project-scoped and authenticated.
- Keep Convex calls aligned with token-bound identity. Use acting-as helpers when Convex functions require `ctx.auth`.
- Do not log secrets, provider keys, session tokens, OAuth codes, API keys, or decrypted project secrets.
- Build output and generated-project execution must remain isolated from the server source tree.
- Build narration is presentation-only and must not block build execution. Its bounded output budget includes hidden reasoning; empty visible responses must try the existing provider fallback rather than count as successful narration. Never stream hidden reasoning to the workspace.
- Narration is prose, not a tool channel. Filter protocol/code payloads before streaming, including openers split across SSE chunks; an all-protocol response is empty and uses the existing fallback.
- GUI launch audits must preserve independent hard signals for viewport layout,
  route/reload coverage, runtime errors, and exercised interactions. A transient
  preview restart may trigger one full re-audit, but must never erase or soften
  a generated-app runtime, layout, route, or interaction defect.

## Work Guidance

- Prefer small service-level changes with targeted tests over broad route rewrites.
- Keep provider adapters behind registry interfaces.
- Treat build sandbox, file tools, shell tools, deploy routes, OAuth, API keys, and project secrets as high-risk.

## Verification

- `npm test` from `web/backend` for backend-wide changes.
- `npm test -- <pattern>` for targeted route/service/tool changes.
- `npm run build:trpc` after TypeScript/tRPC/schema/lib changes.
- Clean deploy check: `npm ci` in `web/backend`, then `npm run build:trpc`.
- Health-alert tests must inject disk, outcome, and notification dependencies so runner capacity and live integrations cannot alter fixture status.

## Child DOX Index

- `agent/AGENTS.md` — agent loop, prompts, planning, native stream, and build orchestration.
- `trpc/AGENTS.md` — tRPC routers and schemas.
- `routes/AGENTS.md` — Express routes.
- `services/AGENTS.md` — backend business/integration services.
- `ws/AGENTS.md` — WebSocket routing and build-event delivery.
- `providers/AGENTS.md` — model/provider adapters and registry.
- `middleware/AGENTS.md` — Express middleware and request gates.
- `lib/AGENTS.md` — backend shared utilities and Convex/auth/env integrations.
- `config/AGENTS.md` — existing SPEC-AGENTS protocol note for generated project config.
