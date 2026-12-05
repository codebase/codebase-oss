# Codebase — AI App Builder

Describe it. We build it. 24 models, live preview, one-click deploy. From idea to live project in seconds.

## Features

- **Multi-Model AI** — MiniMax, GLM, Qwen, Claude, GPT, Gemini, DeepSeek, Kimi, plus first-party Codebase inference
- **Live Preview** — See your app update in real-time as the AI builds it
- **Any Tech Stack** — Vanilla HTML/CSS/JS, React, Vue, Svelte, Next.js, TypeScript
- **Adaptive Q&A** — AI asks clarifying questions before building
- **Plan Review** — See and approve the build plan before code is written
- **Web Search** — Agent can search the web for docs and references (Tavily)
- **Glue Layer** — Cheap LLM router saves tokens by handling non-build interactions
- **Free Turns** — 10 free agent turns for anonymous users, then sign in
- **OAuth** — Google + GitHub via NextAuth, wallet auth via RainbowKit

## Architecture

- **Frontend:** Next.js 15 + Mantine UI + TypeScript
- **Backend:** Express.js + WebSocket for build streaming
- **AI Providers:** Central registry in `backend/providers/registry.js`
- **Auth:** NextAuth v5 (JWT sessions)
- **Database:** Convex (credits, usage, gallery) — PostgreSQL is fully retired
- **Process Manager:** PM2

## Getting Started

```bash
cd web
npm install
cd backend && npm install && cd ..
cp .env.example .env.local  # Configure API keys
npm run dev:all
# ✅ Backend → http://localhost:3001
# ✅ Frontend → http://localhost:3333
```

`npm run dev` still starts only the Next.js frontend. Use `npm run dev:all` for normal workspace development so `/api/*`, tRPC routes, and the `/workspace` builder flow are available. The workspace also expects `NEXT_PUBLIC_CONVEX_URL` in `web/.env.local`; `web/.env.example` points at the default local/self-hosted dev endpoint.

## Environment Variables

See `.env.local` for all configuration. Key vars:

- `DEFAULT_MODEL` — Default AI model for new sessions
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — Google OAuth
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` — GitHub OAuth
- `AUTH_SECRET` — NextAuth session encryption
- `TAVILY_API_KEY` — Web search for the agent
- Provider API keys: `MINIMAX_API_KEY`, `ZHIPU_API_KEY`, `QWEN_API_KEY`, `ANTHROPIC_API_KEY`, etc.

## Deployment

Run behind Caddy with PM2:

```bash
npm run build
pm2 start ecosystem.config.cjs
```

The edge routes `/api/*` to Express (port 3001) and everything else to Next.js (port 3002). NextAuth routes at `/api/auth/*` must hit Next.js, not Express. Edge config lives in `deploy/caddy/`; the Caddy HA pair is still being provisioned, so nginx may still front some environments.

## Links

- Production: https://codebase.design
- Repo: https://github.com/codebase/codebase-oss
