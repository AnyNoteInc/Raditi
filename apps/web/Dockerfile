# The web app as a Next.js standalone server; the uid comes from compose (web: 10001).
#   docker build -f apps/web/Dockerfile --target runtime .
# No `# syntax=` line: Docker's built-in frontend already has cache mounts, and it pulls nothing
# from Docker Hub. Mirrors keep upstream digests, so a mirror is just another NODE_IMAGE.
ARG NODE_IMAGE=node:26.10.0-trixie-slim@sha256:ec7758ee051e457b468b32bde57b0879010b325bb9862718e9615225ce4aaae1

FROM ${NODE_IMAGE} AS toolchain
# Node 26 ships no corepack: pnpm and turbo are pinned to match devEngines / pnpm-lock.yaml
RUN npm install --global pnpm@12.6.0 turbo@2.11.4 && npm cache clean --force
WORKDIR /repo

FROM toolchain AS pruned
COPY . .
RUN turbo prune web --docker

FROM toolchain AS build
COPY --from=pruned /repo/out/json/ ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY --from=pruned /repo/out/full/ ./
ENV NEXT_TELEMETRY_DISABLED=1
# prisma.config.ts reads DATABASE_URL; generate never connects
RUN --mount=type=cache,id=next-cache,target=/repo/apps/web/.next/cache \
    DATABASE_URL=postgresql://build@localhost/build pnpm --filter @repo/db db:generate \
 && pnpm --filter web build

# Split standalone node_modules from compiled .next output so frontend releases only download code.
FROM build AS web-deps
RUN mkdir -p /out/apps/web \
 && cp -a /repo/apps/web/.next/standalone/node_modules /out/node_modules \
 && cp -a /repo/apps/web/.next/standalone/apps/web/node_modules /out/apps/web/node_modules

FROM build AS web-code
RUN rm -rf /repo/apps/web/.next/standalone/node_modules \
           /repo/apps/web/.next/standalone/apps/web/node_modules

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
# Root-owned: dependencies layer first, then compiled standalone code, static assets, and public/.
COPY --from=web-deps /out ./
COPY --from=web-code /repo/apps/web/.next/standalone ./
COPY --from=web-code /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-code /repo/apps/web/public ./apps/web/public
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
USER 10001:10001
EXPOSE 3000
ENTRYPOINT ["node"]
CMD ["apps/web/server.js"]
