FROM node:22-alpine AS dashboard-build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared-types ./packages/shared-types
COPY apps/dashboard ./apps/dashboard
RUN pnpm install --frozen-lockfile --filter @kavach/dashboard...
RUN pnpm --filter @kavach/dashboard... build

FROM caddy:2-alpine AS runtime
RUN addgroup -S -g 1001 caddy && adduser -S -u 1001 -G caddy caddy \
  && mkdir -p /srv/dashboard /data /config \
  && chown -R caddy:caddy /srv/dashboard /data /config
COPY --from=dashboard-build /app/apps/dashboard/dist /srv/dashboard
COPY deploy/proxy/Caddyfile /etc/caddy/Caddyfile
USER 1001:1001
EXPOSE 80 443
