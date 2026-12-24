# =============================================================================
# Dockerfile.server
# Node.js/Express API on Debian slim
#
# Build args (override at build time):
#   docker build --build-arg NODE_VERSION=20 --build-arg SERVER_PORT=9001 .
# =============================================================================

ARG NODE_VERSION=22-bookworm-slim
ARG SERVER_PORT=9000

FROM node:${NODE_VERSION}

# Re-declare after FROM (ARGs before FROM are not available after it)
ARG SERVER_PORT=9000

WORKDIR /app

# The server prefers this ffmpeg over the older one that npm installs (see utils/mediaCore.js)
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

# ── Layer 1: workspace manifests (cached unless package files change) ─────────
COPY package.json package-lock.json ./
COPY shared/ ./shared/
COPY apps/server/package.json ./apps/server/

# ── Layer 2: install deps ─────────────────────────────────────────────────────
# npm ci follows the lockfile strictly. No install scripts are needed: sharp comes ready-built.
RUN npm ci --workspace=cloud-drive-server --omit=dev --ignore-scripts

# ── Layer 3: application source ───────────────────────────────────────────────
COPY apps/server/ ./apps/server/

WORKDIR /app/apps/server

EXPOSE ${SERVER_PORT}

# Not root. docker-compose.yml replaces this with the owner of the storage folder.
USER node

CMD ["node", "bin/www.js"]
