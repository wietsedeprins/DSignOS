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
WORKDIR /app
# Reads videos. A separate program (GPL), not part of our code.
RUN apk add --no-cache ffmpeg
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
USER node
EXPOSE 4100
CMD ["node", "--enable-source-maps", "dist/main.js"]
