# syntax=docker/dockerfile:1
# Two images from one build (deploy/compose.yaml picks the target):
#   server  the NOC server (server/noc), Node 24
#   web     Caddy: HTTPS, the console's static files, /api/* to the server

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# The console, built to talk to the real server over /api (VITE_NOC_API=http).
FROM deps AS web-build
COPY . .
RUN VITE_NOC_API=http npm run build

FROM caddy:2.10-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/dist /srv

# Runs the TypeScript as-is with tsx, like the stub: the server imports the
# console's own types and domain rules (src/), so both build from one source.
FROM deps AS server
COPY tsconfig.json ./
COPY src ./src
COPY server ./server
ENV NODE_ENV=production
RUN mkdir -p /data/snapshots && chown node:node /data/snapshots
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "server/noc/main.ts"]
