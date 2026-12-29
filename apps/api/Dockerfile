FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install --global pnpm@11.29.1
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
RUN pnpm turbo run build --filter=@dsignos/api
RUN pnpm --filter=@dsignos/api --prod --legacy deploy /out

# One-shot job that applies database migrations. Needs the Prisma command line, which the API
# image leaves out.
FROM build AS migrate
WORKDIR /repo/database
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM node:24-alpine
ENV NODE_ENV=production
# Security fixes since the base image was made. Nothing here installs packages, so npm can go.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
USER node
EXPOSE 4000
CMD ["node", "--enable-source-maps", "dist/main.js"]
