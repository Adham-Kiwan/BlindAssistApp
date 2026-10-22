# Build context is the repo root (see docker-compose.yml). Runs the Vite dev server (fine for a local demo).
FROM node:22-slim
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --workspace apps/web --workspace packages/shared

COPY packages/shared packages/shared
COPY apps/web apps/web

EXPOSE 5173
CMD ["npm", "run", "dev", "--workspace", "apps/web", "--", "--host", "0.0.0.0"]
