FROM node:22.17.1-alpine3.22 AS dependencies

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:22.17.1-alpine3.22 AS runtime

ENV NODE_ENV=production

WORKDIR /app

COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json README.md ./
COPY bin ./bin
COPY src ./src

USER node

EXPOSE 3002

CMD ["node", "./bin/codebase-mcp"]
