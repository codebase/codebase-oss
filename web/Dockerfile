# PolyVibe Frontend - Next.js 15
FROM node:20-alpine AS base

# Install dependencies only when needed
FROM base AS deps
RUN apk add --no-cache libc6-compat python3 make g++
WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Next.js collects anonymous telemetry data - disable it
ENV NEXT_TELEMETRY_DISABLED=1

# Next.js inlines NEXT_PUBLIC_* at build time — accept them as build args
ARG NEXT_PUBLIC_BACKEND_HOST=localhost
ARG NEXT_PUBLIC_BACKEND_HTTP_PORT=3001
ARG NEXT_PUBLIC_BACKEND_WS_PORT=3001
ARG NEXT_PUBLIC_BACKEND_PROTOCOL=http
ARG NEXT_PUBLIC_BACKEND_WS_PROTOCOL=ws
ARG NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3232
ARG NEXT_PUBLIC_CONVEX_PUBLIC_URL=http://127.0.0.1:3242
ARG NEXT_PUBLIC_APPWRITE_ENDPOINT=
ARG NEXT_PUBLIC_APPWRITE_PROJECT_ID=
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000

# Release tagging for Sentry. Pass --build-arg APP_VERSION=<git-sha> from CI or
# deploy scripts so stack traces group per-release instead of collapsing to "dev".
ARG APP_VERSION=dev
ARG NEXT_PUBLIC_APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
ENV NEXT_PUBLIC_APP_VERSION=${NEXT_PUBLIC_APP_VERSION}
ENV NEXT_PUBLIC_CONVEX_PUBLIC_URL=${NEXT_PUBLIC_CONVEX_PUBLIC_URL}

# Sentry source-map upload runs during `npm run build` when these are set;
# withSentryConfig is silent when SENTRY_AUTH_TOKEN is absent.
ARG SENTRY_AUTH_TOKEN=
ARG SENTRY_ORG=
ARG SENTRY_PROJECT=
ARG NEXT_PUBLIC_SENTRY_DSN=
ENV SENTRY_AUTH_TOKEN=${SENTRY_AUTH_TOKEN}
ENV SENTRY_ORG=${SENTRY_ORG}
ENV SENTRY_PROJECT=${SENTRY_PROJECT}
ENV NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN}

RUN npm run build

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV BACKEND_HTTP_BASE="http://127.0.0.1:3001"

# Carry release identifier into the runtime so sentry.server.config.ts can tag
# events. NEXT_PUBLIC_APP_VERSION is already inlined client-side at build time.
ARG APP_VERSION=dev
ARG NEXT_PUBLIC_APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
ENV NEXT_PUBLIC_APP_VERSION=${NEXT_PUBLIC_APP_VERSION}

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public

# Set the correct permission for prerender cache
RUN mkdir .next
RUN chown nextjs:nodejs .next

# Automatically leverage output traces to reduce image size
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]

