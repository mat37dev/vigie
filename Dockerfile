# One image for the three services of compose.yaml: the site (`next start`), the migrations and the scheduled
# collection. The scripts run TypeScript with tsx and need the full dependency tree, so the image keeps
# node_modules and starts Next.js with `next start` rather than the standalone output, which would not make it
# smaller.

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
# The build needs no database or secret; the fonts are downloaded here, once, by next/font.
RUN npm run build && rm -rf .next/cache

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000
COPY --from=build --chown=node:node /app ./
# The built-in unprivileged user of the Node.js images.
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start"]
