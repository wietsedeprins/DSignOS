FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install --global pnpm@11.29.1
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
RUN pnpm turbo run build --filter=@dsignos/site

FROM caddy:2-alpine
COPY apps/site/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/site/dist /srv
