# Makes the package for a Raspberry Pi on a computer that has Docker but not Node.js:
#   docker build -f apps/player-agent/Dockerfile --output release .
# The player itself does not run in Docker.
FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install --global pnpm@11.29.1
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
RUN pnpm player:package

FROM scratch
COPY --from=build /repo/release/dsignos-player.tar.gz /
