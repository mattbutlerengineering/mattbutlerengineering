# Build stage
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS builder

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

# Copy workspace config
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
# Root package.json declares pnpm.patchedDependencies; pnpm hashes the patch
# file during install, so the patches/ dir must be present or install exits 254.
COPY patches ./patches

# Copy package.json files for all workspace packages we depend on
COPY packages/types/package.json ./packages/types/
COPY packages/config/package.json ./packages/config/
COPY packages/auth/package.json ./packages/auth/
COPY packages/availability/package.json ./packages/availability/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/agent-core/package.json ./packages/agent-core/
COPY packages/rialto/package.json ./packages/rialto/
COPY packages/rialto-catalog/package.json ./packages/rialto-catalog/
COPY packages/sentry/package.json ./packages/sentry/
COPY packages/database/package.json ./packages/database/
COPY packages/service-bootstrap/package.json ./packages/service-bootstrap/
COPY services/agent/package.json ./services/agent/

# Install all dependencies.
# --ignore-scripts: the `postinstall: prisma generate` script would run here,
# before the Prisma schema is copied (below), and fail with "Could not find
# Prisma Schema". The client is generated explicitly via `db:generate` in the
# build step after the schema is copied. (postinstall still runs for local/CI.)
# The store is pruned in the same RUN so the layer does not carry every package twice (#12699).
RUN pnpm install --frozen-lockfile --ignore-scripts && \
    rm -rf "$(pnpm store path)"

# Copy tsconfig files (needed for build, changes rarely)
COPY packages/types/tsconfig.json ./packages/types/
COPY packages/config/typescript ./packages/config/typescript
COPY packages/auth/tsconfig.json ./packages/auth/
COPY packages/availability/tsconfig.json ./packages/availability/
COPY packages/api-client/tsconfig.json ./packages/api-client/
COPY packages/agent-core/tsconfig.json ./packages/agent-core/
COPY packages/rialto/tsconfig.json packages/rialto/tsconfig.lib.json ./packages/rialto/
COPY packages/rialto-catalog/tsconfig.json packages/rialto-catalog/tsconfig.build.json ./packages/rialto-catalog/
COPY packages/sentry/tsconfig.json ./packages/sentry/
COPY packages/database/tsconfig.json ./packages/database/
COPY packages/service-bootstrap/tsconfig.json ./packages/service-bootstrap/
COPY services/agent/tsconfig.json ./services/agent/

# Copy Prisma schema (needed for db:generate)
COPY services/agent/prisma ./services/agent/prisma

# Copy source code (most frequently changing layer — last)
COPY packages/types/src ./packages/types/src
COPY packages/auth/src ./packages/auth/src
COPY packages/availability/src ./packages/availability/src
COPY packages/api-client/src ./packages/api-client/src
COPY packages/agent-core/src ./packages/agent-core/src
COPY packages/rialto/src ./packages/rialto/src
COPY packages/rialto/scripts ./packages/rialto/scripts
COPY packages/rialto/vite.config.lib.ts ./packages/rialto/vite.config.lib.ts
COPY packages/rialto-catalog/src ./packages/rialto-catalog/src
COPY packages/sentry/src ./packages/sentry/src
COPY packages/database/src ./packages/database/src
COPY packages/service-bootstrap/src ./packages/service-bootstrap/src
COPY services/agent/src ./services/agent/src
# Build workspace packages and service in a single layer
RUN pnpm --filter @mbe/types build && \
    pnpm --filter @mbe/auth build && \
    pnpm --filter @mbe/availability build && \
    pnpm --filter @mbe/agent-core build && \
    pnpm --filter @mbe/api-client build && \
    pnpm --filter @mattbutlerengineering/rialto build && \
    pnpm --filter @mbe/rialto-catalog build && \
    pnpm --filter @mbe/sentry build && \
    pnpm --filter @mbe/database build && \
    pnpm --filter @mbe/service-bootstrap build && \
    pnpm --filter @mbe/agent-service db:generate && \
    pnpm --filter @mbe/agent-service build

# Production stage
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS runner

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 app

# Copy workspace config
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
# Root package.json declares pnpm.patchedDependencies; pnpm hashes the patch
# file during install, so the patches/ dir must be present or install exits 254.
COPY patches ./patches

# Copy package.json files
COPY packages/types/package.json ./packages/types/
COPY packages/config/package.json ./packages/config/
COPY packages/auth/package.json ./packages/auth/
COPY packages/availability/package.json ./packages/availability/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/agent-core/package.json ./packages/agent-core/
COPY packages/rialto/package.json ./packages/rialto/
COPY packages/rialto-catalog/package.json ./packages/rialto-catalog/
COPY packages/sentry/package.json ./packages/sentry/
COPY packages/database/package.json ./packages/database/
COPY packages/service-bootstrap/package.json ./packages/service-bootstrap/
COPY services/agent/package.json ./services/agent/

# Install production dependencies only (Prisma client is copied from builder)
# quickjs-emscripten ships prebuilt WASM (@jitl/quickjs-wasmfile-*) — zero native compilation.
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --ignore-scripts && \
    rm -rf "$(pnpm store path)" && \
    node --input-type=module -e "import { createRequire } from 'node:module'; import { dirname, join } from 'node:path'; import { existsSync } from 'node:fs'; const req = createRequire('/app/services/agent/package.json'); const qjsReq = createRequire(req.resolve('quickjs-emscripten/package.json')); const entry = qjsReq.resolve('@jitl/quickjs-wasmfile-release-sync'); const wasm = join(dirname(entry), 'emscripten-module.wasm'); if (!existsSync(wasm)) throw new Error('Missing QuickJS WASM asset: ' + wasm);"

# Copy compiled workspace packages
COPY --from=builder /app/packages/types/dist ./packages/types/dist
COPY --from=builder /app/packages/auth/dist ./packages/auth/dist
COPY --from=builder /app/packages/availability/dist ./packages/availability/dist
COPY --from=builder /app/packages/agent-core/dist ./packages/agent-core/dist
COPY --from=builder /app/packages/api-client/dist ./packages/api-client/dist
COPY --from=builder /app/packages/rialto/dist ./packages/rialto/dist
COPY --from=builder /app/packages/rialto-catalog/dist ./packages/rialto-catalog/dist
COPY --from=builder /app/packages/sentry/dist ./packages/sentry/dist
COPY --from=builder /app/packages/database/dist ./packages/database/dist
COPY --from=builder /app/packages/service-bootstrap/dist ./packages/service-bootstrap/dist

# Copy built agent service
COPY --from=builder /app/services/agent/dist ./services/agent/dist
# Copy generated Prisma client (tsc doesn't copy .js files from src/ to dist/)
COPY --from=builder /app/services/agent/src/generated/prisma ./services/agent/dist/generated/prisma

USER app

WORKDIR /app/services/agent

EXPOSE 3003

CMD ["node", "--conditions", "production", "dist/index.js"]
