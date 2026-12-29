FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install --global pnpm@11.29.1
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --prefer-offline
RUN pnpm turbo run build --filter=@dsignos/worker
RUN pnpm --filter=@dsignos/worker --prod --legacy deploy /out

FROM node:24-alpine
ENV NODE_ENV=production
# Security fixes since the base image was made. Nothing here installs packages, so npm can go.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn*
WORKDIR /app
# Reads and converts videos, and draws the pages of a PDF. Separate programs (GPL), not part of our
# code. The font is for documents and drawings that do not bring their own.
RUN apk add --no-cache ffmpeg poppler-utils font-liberation
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
USER node
EXPOSE 4100
CMD ["node", "--enable-source-maps", "dist/main.js"]
