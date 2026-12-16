# syntax=docker/dockerfile:1

# ---- Build stage ----
FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies from the lockfile first for better layer caching.
COPY package*.json ./
RUN npm ci

# Compile TypeScript sources.
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- Runtime stage ----
FROM node:22-alpine AS runtime

ENV NODE_ENV=production \
    KIWIX_MCP_HOST=0.0.0.0 \
    KIWIX_MCP_PORT=8788 \
    KIWIX_MCP_TRANSPORT=http

WORKDIR /app

# Install production dependencies only.
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled output from the build stage.
COPY --from=builder /app/dist ./dist

# Run as the unprivileged built-in "node" user.
USER node

EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.KIWIX_MCP_PORT || 8788) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js", "--http"]
