# Codebase Backend - Node.js Express Server
# Two-stage build: stage 1 compiles tRPC, stage 2 runs production.

ARG NODE_VERSION=22.16.0
FROM node:${NODE_VERSION}-alpine AS builder

RUN apk add --no-cache bash git python3 make g++

WORKDIR /app

# Install ALL deps (devDependencies needed for tsc)
COPY backend/package*.json ./
RUN npm ci

# Copy backend source and convex schema (needed for tRPC type generation)
COPY backend/ .
COPY convex/ /convex-src/

# Build tRPC types — output goes to dist/
RUN npx tsc && ln -sf /convex-src dist/convex

# ─── Production stage ────────────────────────────────────────
FROM node:${NODE_VERSION}-alpine

RUN apk add --no-cache bash git python3 make g++

WORKDIR /app

# Install production deps only — this is the set that ships.
COPY backend/package*.json ./
RUN npm ci --omit=dev

# Copy compiled tRPC output from builder, then overlay the real
# convex source (tsc may emit stubs that conflict with runtime schema).
COPY --from=builder /app/dist ./dist
RUN rm -rf dist/convex
COPY --from=builder /convex-src ./dist/convex

# Source modules resolve generated Convex references at /convex after the
# backend is flattened into /app. Give that tree access to the backend's
# installed Convex package so ESM resolution works from the absolute path.
COPY --from=builder /convex-src /convex
RUN ln -s /app/node_modules /convex/node_modules

# Copy backend source (server.js, agent/, routes/, etc.)
COPY backend/ .

# projectService resolves the production scaffold registry at /scaffolding.
COPY scaffolding/ /scaffolding/

# The hosted MCP endpoint (routes/mcp.js) shares the tool definitions of the
# @codebase/mcp-server package by relative path. package.json marks them ESM.
COPY mcp-server/package.json /mcp-server/package.json
COPY mcp-server/src/ /mcp-server/src/

RUN test -f /scaffolding/scaffold-vanilla/.codebase/scaffold-manifest.json \
    && test -f /convex/_generated/api.js \
    && node -e "import('/convex/_generated/api.js').then(m => { if (!m.api || !m.internal) process.exit(1) })" \
    && node -e "import('/mcp-server/src/register.js').then(m => { if (!m.registerCodebaseTools) process.exit(1) })"

# Release tagging for Sentry
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

RUN mkdir -p generated-projects

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3001/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

CMD ["node", "server.js"]
