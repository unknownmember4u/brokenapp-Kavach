FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY internal ./internal
COPY services/api ./services/api
RUN pnpm install --frozen-lockfile --filter @kavach/api...

FROM deps AS build
RUN pnpm --filter @kavach/api... build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/internal ./internal
COPY --from=build /app/services/api/dist ./services/api/dist
COPY --from=build /app/services/api/migrations ./services/api/migrations
COPY --from=build /app/services/api/package.json ./services/api/package.json
RUN chown -R node:node /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "services/api/dist/server.js"]
