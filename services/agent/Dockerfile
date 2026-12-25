# Three stages (ADR-080): `turbo prune` derives this service's slice of the
# monorepo from the lockfile, so there are no hand-maintained COPY lists and the
# install layers only change with the pruned manifests and lockfile.

# Prepare stage
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS prepare

WORKDIR /app

# Standalone turbo, pinned to root devDependencies.turbo. The checksums are the
# release's published SHA256SUMS values; bump all three together.
# Plain wget + sha256sum (not `ADD --checksum`) keeps this portable across builders.
ARG TURBO_VERSION=2.11.13
RUN set -eu; \
    case "$(uname -m)" in \
      x86_64) arch=x86_64; sum=58533bbdb051dfa633d84200012e35817cee801bab9df47c33e24140e3ebfc43 ;; \
      aarch64) arch=aarch64; sum=20142d3afa8c0978d812cde57d9e970f982620724836cee13cd0ba6cae0d0f4c ;; \
      *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;; \
    esac; \
    wget -q -O /tmp/turbo.tar.gz "https://github.com/vercel/turborepo/releases/download/v${TURBO_VERSION}/turbo-${TURBO_VERSION}-${arch}-unknown-linux-musl.tar.gz"; \
    echo "${sum}  /tmp/turbo.tar.gz" > /tmp/turbo.sha256; \
    sha256sum -c /tmp/turbo.sha256; \
    tar -xzf /tmp/turbo.tar.gz -C /usr/local/bin turbo; \
    chmod 755 /usr/local/bin/turbo; \
    rm /tmp/turbo.tar.gz /tmp/turbo.sha256

COPY . .
ENV TURBO_TELEMETRY_DISABLED=1
# out/json: pruned lockfile, manifests and patches/. out/full: sources.
RUN turbo prune @mbe/agent-service --docker

# Build stage
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS builder

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

COPY --from=prepare /app/out/json/ ./
# --ignore-scripts: the `postinstall: prisma generate` script would run here,
# before the Prisma schema is copied (below), and fail with "Could not find
# Prisma Schema". Turbo runs `db:generate` before the build instead.
# The store is pruned in the same RUN so the layer does not carry every package twice (#12699).
RUN pnpm install --frozen-lockfile --ignore-scripts && \
    rm -rf "$(pnpm store path)"

# Source code (most frequently changing layer — last)
COPY --from=prepare /app/out/full/ ./
ENV TURBO_TELEMETRY_DISABLED=1
RUN pnpm turbo run build --filter=@mbe/agent-service...

# Gather every dist/ so the runner needs one COPY and no per-package list.
# The generated Prisma client goes into dist/ (tsc doesn't copy its .js files).
RUN mkdir -p services/agent/dist/generated/prisma /artifacts && \
    cp -R services/agent/src/generated/prisma/. services/agent/dist/generated/prisma && \
    find packages services -name node_modules -prune -o -type d -name dist -prune -print > /tmp/artifacts.txt && \
    tar -cf /tmp/artifacts.tar -T /tmp/artifacts.txt && \
    tar -xf /tmp/artifacts.tar -C /artifacts

# Production stage
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS runner

RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 app

COPY --from=prepare /app/out/json/ ./

# Install production dependencies only (Prisma client is copied from builder)
# quickjs-emscripten ships prebuilt WASM (@jitl/quickjs-wasmfile-*) — zero native compilation.
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --ignore-scripts && \
    rm -rf "$(pnpm store path)" && \
    node --input-type=module -e "import { createRequire } from 'node:module'; import { dirname, join } from 'node:path'; import { existsSync } from 'node:fs'; const req = createRequire('/app/services/agent/package.json'); const qjsReq = createRequire(req.resolve('quickjs-emscripten/package.json')); const entry = qjsReq.resolve('@jitl/quickjs-wasmfile-release-sync'); const wasm = join(dirname(entry), 'emscripten-module.wasm'); if (!existsSync(wasm)) throw new Error('Missing QuickJS WASM asset: ' + wasm);"

# Compiled workspace packages and service, with the generated Prisma client
COPY --from=builder /artifacts/ ./

USER app

WORKDIR /app/services/agent

EXPOSE 3003

CMD ["node", "--conditions", "production", "dist/index.js"]
