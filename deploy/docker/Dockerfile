# syntax=docker/dockerfile:1
#
# FluxIQ Core: the panel, its API and the client gateway in one image.
#
#   docker build -f deploy/docker/Dockerfile -t fluxiq-core .   (from the repository root)
#
# One image serves the self-hosted and service profiles. The profile
# (server.profile), the public origin, the gateway's Origin allowlist and every
# secret are runtime settings, read from the settings file FLUXIQ_SETTINGS_FILE
# names, never build arguments, so nothing private is baked in.
# docs/operations/self-hosting.md is the operator's guide.
#
# Release builds pin NODE_IMAGE to a digest (node:22-trixie-slim@sha256:...),
# as the hosted production plan's supply-chain row requires; the default tag is
# for local builds. Both stages use the same image, so the native sqlite3 the
# build stage compiles or downloads matches the runtime's libc and architecture.
# Debian 13 (trixie, glibc 2.41), not 12 (bookworm, glibc 2.36): sqlite3 6's
# prebuilt Linux binary needs glibc 2.38, installs on bookworm without
# complaint, and fails to load at `next build` ("GLIBC_2.38 not found").

ARG NODE_IMAGE=node:22-trixie-slim
ARG PNPM_VERSION=9.15.0
# The Docker command line, for the docker driver of a hosted rehearsal's
# dedicated browsers (one runner container per environment). It is only a
# client: the engine's socket is given to Core only by a deployment with
# dedicated browsers (fluxiq-cloud's override), never by default.
ARG DOCKER_CLI_IMAGE=docker:28-cli

FROM ${DOCKER_CLI_IMAGE} AS docker-cli

# --- build: the whole workspace, built as CI builds it ----------------------
FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION

# sqlite3 falls back to node-gyp when no prebuilt Linux binary matches.
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global "pnpm@${PNPM_VERSION}"

ENV CI=true \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# Manifests first, so the install layer survives edits to source.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/web/package.json ./apps/web/
COPY packages/cloud/package.json ./packages/cloud/
COPY packages/client-gateway-websocket/package.json ./packages/client-gateway-websocket/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/fluxiq/package.json ./packages/fluxiq/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/ui-components/package.json ./packages/ui-components/
RUN pnpm install --frozen-lockfile

COPY . .

# The root build: Core's libraries to their stamped dist, then the panel
# (the client gateway bundle, `next build`, and the runtime identity check that
# refuses a panel compiled from Core's source). FLUXIQ_WEB_STANDALONE=1 makes
# next.config.ts add `output: "standalone"`. The image has no git, so the build
# cache runs every step uncached (scripts/build-cache/run-step.mjs).
ENV FLUXIQ_WEB_STANDALONE=1
# `next build` type-checks the whole panel in a worker process, which needs more
# V8 heap than Node's default old-space limit allows (a 4 GB Docker VM aborted
# with FatalProcessOutOfMemory). `pnpm build` runs apps/web/scripts/next-build,
# which sets that heap (3584 MB, BUILD_HEAP_MB in build-heap-mb.mjs) for the
# build only, never the runtime, so image and local builds share one value.
# Type checking stays on. Keep it under the build machine's memory.
RUN pnpm build
# The operator's command lines are imported by no route, so Next's trace of
# the panel leaves part of what they load out of the standalone output (the
# SDK's command table the `fluxiq` bin dispatches through, for one). Trace them
# as Next traces a route and add what is missing; cli-check.mjs proves it below.
RUN node deploy/docker/trace-cli.mjs apps/web/.next/standalone \
  packages/fluxiq/dist/server/cli/main.js packages/fluxiq/dist/platform/provisioning/cli/main.js

# --- runtime: the standalone server, non-root, writable only at /data -------
FROM ${NODE_IMAGE} AS runtime

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    FLUXIQ_ROOT=/data \
    FLUXIQ_SETTINGS_FILE=/app/deploy/fluxiq.settings.json \
    FLUXIQ_GATEWAY_SERVER_MODULE=/app/apps/web/.server-runtime/client-gateway-server.mjs

# Core reads its server settings only from the settings file
# FLUXIQ_SETTINGS_FILE names, and an unset server.profile is local: the
# loopback admin account and no setup code, which a container reachable from a
# network must never run. So the image's own file (deploy/fluxiq.settings.json)
# says self-hosted, with the gateway on every interface so a reverse proxy on
# the container network reaches it, and the CMD runs require-profile.mjs first,
# which refuses to start a server whose settings file (the image's, or the
# operator's that replaces it) names any profile but self-hosted or service.
# self-hosted then refuses to start without server.publicOrigin, and a gateway
# bound beyond loopback without server.gateway.allowedOrigins, so a forgotten
# setting fails closed (never ready) instead of opening it. HOSTNAME is Next's
# bind address. Neither port is meant to be published to the internet directly.

WORKDIR /app
# Application files stay owned by root: the runtime user can read, not write.
COPY --from=build /app/apps/web/.next/standalone/ ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/.server-runtime ./apps/web/.server-runtime
COPY deploy/docker/healthcheck.mjs ./deploy/healthcheck.mjs
COPY deploy/docker/one-core.mjs ./deploy/one-core.mjs
COPY deploy/docker/cli-check.mjs ./deploy/cli-check.mjs
COPY deploy/docker/require-profile.mjs ./deploy/require-profile.mjs
COPY deploy/docker/fluxiq.settings.json ./deploy/fluxiq.settings.json
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
# One copy of Core in the server process. The panel imports Core through Node
# (apps/web/scripts/core-bridge), and the client gateway bundle, loaded by a
# native import at runtime with `fluxiq` external, resolves `fluxiq/server` up
# to the same apps/web/node_modules/fluxiq. The panel's traces carry what both
# need (apps/web/scripts/core-trace fails a build whose traces lack it), so
# the standalone output holds the one Core both load, at packages/fluxiq. The
# image build fails if any of them resolves another copy, or if the operator
# command lines (packages/fluxiq/dist/platform/provisioning/cli/main.js, and
# the `fluxiq` bin's storage, backup and export, on the same Core) cannot load.
# The command lines reach the standalone output through trace-cli.mjs in the
# build stage; cli-check.mjs runs each command's --help from the image's own
# files. /usr/local/bin/fluxiq runs that bin, so an operator types
# `docker compose exec fluxiq fluxiq backup create ...`
# (docs/operations/backup-and-restore.md).
RUN node deploy/one-core.mjs apps/web/.next/server/chunks apps/web/.next/server/chunks/ssr apps/web/.server-runtime \
  && node packages/fluxiq/dist/platform/provisioning/cli/main.js accounts --help > /dev/null \
  && node deploy/cli-check.mjs packages/fluxiq/dist/server/cli/main.js \
  && printf '#!/bin/sh\nexec node /app/packages/fluxiq/dist/server/cli/main.js "$@"\n' > /usr/local/bin/fluxiq \
  && chmod 0755 /usr/local/bin/fluxiq

# /data holds .fluxiq (accounts, workspaces, the generated setup code). It is
# the only path the runtime user may write; run the container with a
# read-only root (`--read-only`, or `read_only: true` in Compose) and tmpfs
# mounts at /tmp and at Next's cache directory, created here as the mount point.
RUN mkdir -p /data /app/apps/web/.next/cache && chown node:node /data && chmod 0700 /data
VOLUME ["/data"]
USER node

# 3000: panel and API. 4777: client gateway (the proxy routes /client to it).
# The provisioning listener (service profile only) is deliberately not
# exposed: it binds a private network address of the operator's choosing.
EXPOSE 3000 4777

# Liveness only; /api/ready says whether the runtime and gateway are up.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD ["node", "/app/deploy/healthcheck.mjs", "/api/health"]

# require-profile.mjs refuses a settings file that names no self-hosted or
# service profile; then the shell is replaced by the server (exec), so the
# server gets the stop signal and drains exactly as before.
CMD ["sh", "-c", "node deploy/require-profile.mjs && exec node apps/web/server.js"]
