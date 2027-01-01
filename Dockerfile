# All images of DSignOS. Docker Compose picks the one it needs with `target`, and what they share is
# built once. See ADR-107.
FROM node:24-alpine AS base
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@11.29.1

# Only the files that decide which dependencies there are, so that a change in the code does not
# install them again. Found by name: a new package needs nothing here.
FROM base AS manifests
COPY . .
RUN mkdir /manifests && find . -name package.json | cpio -pd /manifests \
  && cp pnpm-lock.yaml pnpm-workspace.yaml /manifests

FROM base AS dependencies
COPY --from=manifests /manifests ./
# The downloads stay on this machine for the next time, outside the images. One at a time, or each
# would download the same.
RUN --mount=type=cache,id=dsignos-pnpm,sharing=locked,target=/pnpm-store \
  pnpm install --frozen-lockfile --store-dir=/pnpm-store

# Everything in one go: the shared packages once, and the apps next to each other. Turborepo
# remembers the result of each package, so what did not change is not built again.
FROM dependencies AS build
# CI checks the types of the dashboard on every change, so Next.js does not do it again here.
ENV SKIP_TYPECHECK=1
COPY . .
RUN --mount=type=cache,id=dsignos-turbo,target=/turbo-cache \
  --mount=type=cache,id=dsignos-next,target=/repo/apps/web/.next/cache \
  pnpm turbo run build --cache-dir=/turbo-cache --filter=@dsignos/api --filter=@dsignos/worker \
  --filter=@dsignos/web --filter=@dsignos/site
# The built packages, without source code, in the place where their dependencies expect them.
RUN mkdir /built && find packages/*/dist database/dist apps/api/dist apps/worker/dist -type f \
  | cpio -pd /built

# What only production needs. These layers are large and change only with the dependencies.
FROM base AS api-dependencies
COPY --from=manifests /manifests ./
RUN --mount=type=cache,id=dsignos-pnpm,sharing=locked,target=/pnpm-store \
  pnpm install --frozen-lockfile --prod --filter=@dsignos/api... --store-dir=/pnpm-store \
  && rm pnpm-lock.yaml pnpm-workspace.yaml

FROM base AS worker-dependencies
COPY --from=manifests /manifests ./
RUN --mount=type=cache,id=dsignos-pnpm,sharing=locked,target=/pnpm-store \
  pnpm install --frozen-lockfile --prod --filter=@dsignos/worker... --store-dir=/pnpm-store \
  && rm pnpm-lock.yaml pnpm-workspace.yaml

# Also the Prisma command line, which the other images leave out.
FROM base AS database-dependencies
COPY --from=manifests /manifests ./
RUN --mount=type=cache,id=dsignos-pnpm,sharing=locked,target=/pnpm-store \
  pnpm install --frozen-lockfile --filter=@dsignos/database --store-dir=/pnpm-store \
  && rm pnpm-lock.yaml pnpm-workspace.yaml

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
# Security fixes since the base image was made. Nothing here installs packages, so npm can go.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*

# One-shot job that applies database migrations, and the commands for the first administrator.
FROM runtime AS migrate
WORKDIR /repo/database
COPY --from=database-dependencies /repo /repo
COPY --from=build /built/database/dist ./dist
COPY database/prisma.config.ts database/schema.prisma ./
COPY database/migrations ./migrations
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM runtime AS api
WORKDIR /repo/apps/api
COPY --from=api-dependencies /repo /repo
COPY --from=build /built/packages /repo/packages
COPY --from=build /built/database /repo/database
COPY --from=build /built/apps/api ./
USER node
EXPOSE 4000
CMD ["node", "--enable-source-maps", "dist/main.js"]

FROM runtime AS worker
# Reads and converts videos, and draws the pages of a PDF. Separate programs (GPL), not part of our
# code. The font is for documents and drawings that do not bring their own.
RUN apk add --no-cache ffmpeg poppler-utils font-liberation
WORKDIR /repo/apps/worker
COPY --from=worker-dependencies /repo /repo
COPY --from=build /built/packages /repo/packages
COPY --from=build /built/database /repo/database
COPY --from=build /built/apps/worker ./
USER node
EXPOSE 4100
CMD ["node", "--enable-source-maps", "dist/main.js"]

FROM runtime AS web
ENV NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

FROM caddy:2-alpine AS website
COPY apps/site/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/site/dist /srv
