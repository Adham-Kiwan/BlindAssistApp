# Build context is the repo root (see docker-compose.yml) so the shared package is reachable.
FROM node:22-slim
WORKDIR /app

# ffmpeg reads the live stream and cuts it into JPEGs (P3-T03, D-037). Installed first so this slow
# download stays in Docker's cache when only the code changes.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

# Copy every workspace's package.json first so `npm ci` can use the root lockfile and Docker can cache it.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --workspace apps/api --workspace packages/shared --omit=dev

COPY packages/shared packages/shared
COPY apps/api apps/api

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "apps/api/src/index.js"]
