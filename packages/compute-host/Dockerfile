# syntax=docker/dockerfile:1
#
# The FluxIQ compute host: one image, run as two containers on a machine that hosts environments.
#
#   docker build -f packages/compute-host/Dockerfile -t fluxiq-compute-host .   (from the repository root)
#
#   join      one-shot: reads the join token on standard input, writes the state volumes, starts the two below
#   agent     faces the network, holds no Docker socket (design section 14, M5)
#   executor  holds the Docker socket, runs with --network none, takes typed operations over a Unix socket
#   replace   one-shot: swaps the agent and executor for this image after a verified update
#
# Release builds pin both base images by digest and are signed by the release key (H1); a host runs
# only images whose signature verifies against the key it pinned at join.

ARG NODE_IMAGE=node:22-trixie-slim
ARG PNPM_VERSION=9.15.0
ARG DOCKER_CLI_IMAGE=docker:28-cli

FROM ${DOCKER_CLI_IMAGE} AS docker-cli

FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global "pnpm@${PNPM_VERSION}"
ENV CI=true
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/fluxiq/package.json ./packages/fluxiq/
COPY packages/compute-host/package.json ./packages/compute-host/
RUN pnpm install --frozen-lockfile --filter @fluxiq/compute-host...
COPY packages/contracts ./packages/contracts
COPY packages/sdk ./packages/sdk
COPY packages/fluxiq ./packages/fluxiq
COPY packages/compute-host ./packages/compute-host
COPY tsconfig.base.json ./
COPY scripts ./scripts
RUN pnpm --filter @fluxiq/contracts --filter @fluxiq/sdk --filter fluxiq build \
  && pnpm --filter @fluxiq/compute-host build \
  && pnpm deploy --filter @fluxiq/compute-host --prod /out

FROM ${NODE_IMAGE}
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=build /out /opt/fluxiq-compute-host
# The agent runs as an unprivileged user; the executor's access to the socket is the socket's own.
RUN mkdir -p /state /link && chown node:node /state /link
WORKDIR /opt/fluxiq-compute-host
ENV NODE_ENV=production
ENTRYPOINT ["node", "/opt/fluxiq-compute-host/dist/main.js"]
