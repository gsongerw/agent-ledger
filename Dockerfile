# syntax=docker/dockerfile:1
# Agent Ledger: one image that serves the API and the built web app on port 3000.

FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo

# Install dependencies from the lockfile first so this layer caches well.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY seed/package.json seed/
COPY server/package.json server/
COPY web/package.json web/
COPY e2e/package.json e2e/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build \
 && pnpm --filter @agent-ledger/server deploy --legacy --prod /out/server \
 && cp -r web/dist /out/web-dist

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
WORKDIR /app
COPY --from=build /out/server/package.json server/package.json
COPY --from=build /out/server/node_modules server/node_modules
COPY --from=build /out/server/dist server/dist
COPY --from=build /out/server/drizzle server/drizzle
COPY --from=build /out/web-dist web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Applies migrations, seeds Example Corp sample data if the database is empty, then serves.
CMD ["sh", "-c", "node server/dist/migrate.js && node server/dist/seed.js && exec node server/dist/index.js"]
