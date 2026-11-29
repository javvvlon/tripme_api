# syntax=docker/dockerfile:1.7
#
# TripMe API image for the VPS. Build from the repository root:
#   docker build -f deploy/Dockerfile -t tripme_api:local .
# deploy/Dockerfile.dockerignore limits the context to package*.json,
# tsconfig.json and src/, so a stray .env can never enter the build.
#
# The runtime stage holds dist/ and production node_modules only; npm itself
# is removed. Migrations are not run on start:
#   docker compose run --rm --no-deps api node dist/shared/database/migrate.js

ARG NODE_VERSION=22.23

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build \
 && find dist \( -name '*.spec.*' -o -name '*.d.ts' -o -name '*.map' \) -delete

FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force

FROM node:${NODE_VERSION}-alpine AS runtime
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production \
    PORT=3001 \
    NODE_OPTIONS=--max-old-space-size=384
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3001/api/v1/health || exit 1
CMD ["node", "dist/main.js"]
