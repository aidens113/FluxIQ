// Boots an embedded zero-panel, zero-daemon FluxIQ runtime on a local directory, binds any
// environments and model in-process, serves `/api/fluxnode/v1` on `127.0.0.1:0`, and returns an SDK handle.

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { FluxIQ as NodeFluxIQ } from "@fluxiq/sdk";
import { FluxIQ as FluxIQRuntime } from "../framework/index.ts";
import { fluxNodeApiHandler } from "../server/fluxnode-api/index.ts";
import { initializeFluxIQServerStorage } from "../server/headless/index.ts";
import {
  startLocalClientGateway,
  validateLocalClientGatewayOptions,
  type LocalClientGatewayController
} from "./client-gateway-host.ts";
import {
  connectLocalEnvironments,
  isLocalEnvironmentBinding,
  type LocalEnvironmentConnections
} from "./environment-bridge.ts";
import {
  createLocalManagedHostLeases,
  type LocalManagedHostLeaseController
} from "./managed-host-leases.ts";
import { bindLocalModel, prepareLocalModelResolver } from "./model-binding.ts";
import type { LocalFluxIQ, LocalFluxIQOptions, LocalModelConfig } from "./types.ts";

/** Creates an embedded local FluxIQ instance with zero panel or daemon. */
export async function createLocalFluxIQ(options: LocalFluxIQOptions = {}): Promise<LocalFluxIQ> {
  const environments = options.environments ?? [];
  const checkedEnvIds = new Set(
    environments.map((entry) =>
      defineEnvironment(isLocalEnvironmentBinding(entry) ? entry.environment : entry).id
    )
  );
  const modelResolver = prepareLocalModelResolver(options.model);
  if (options.clientGateway !== undefined) {
    validateLocalClientGatewayOptions(options.clientGateway);
  }

  const ownTempDir = options.dataDir === undefined;
  const dataDir = ownTempDir ? await mkdtemp(path.join(os.tmpdir(), "fluxiq-local-")) : path.resolve(options.dataDir!);
  if (!ownTempDir) await mkdir(dataDir, { recursive: true });

  const domainId = checkedEnvIds.size === 1 ? [...checkedEnvIds][0] : undefined;
  let runtime: FluxIQRuntime | undefined;
  let connections: LocalEnvironmentConnections | undefined;
  let managedHostLeases: LocalManagedHostLeaseController | undefined;
  let clientGatewayHost: LocalClientGatewayController | undefined;
  let server: HttpServer | undefined;
  let closePromise: Promise<void> | undefined;

  const cleanup = async (): Promise<void> => {
    const errors: unknown[] = [];
    if (managedHostLeases) {
      try {
        await managedHostLeases.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (runtime) {
      try {
        await runtime.programs.fluxNodes.close?.();
      } catch (error) {
        errors.push(error);
      }
    }
    if (connections) {
      try {
        await connections.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (clientGatewayHost) {
      try {
        await clientGatewayHost.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (server) {
      try {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => {
          server!.close((error) => (error ? reject(error) : resolve()));
        });
      } catch (error) {
        errors.push(error);
      }
    }
    if (runtime) {
      try {
        await runtime.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (ownTempDir) {
      try {
        await rm(dataDir, { recursive: true, force: true });
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "local_fluxiq.close_failed");
  };

  try {
    runtime = new FluxIQRuntime({
      rootDir: dataDir,
      ...(domainId === undefined ? {} : { domainId }),
      loadEnv: false,
      envFiles: [],
      modelProvidersEnabled: false,
      iam: { profile: "local" }
    });
    await initializeFluxIQServerStorage(runtime);
    runtime.programs.automationStudio.bindLlmExecutionProvider(modelResolver);
    connections = await connectLocalEnvironments(runtime, environments);
    if (options.clientGateway !== undefined) {
      managedHostLeases = createLocalManagedHostLeases(runtime);
      clientGatewayHost = await startLocalClientGateway(runtime, options.clientGateway);
    }

    const fluxNodesForApi = managedHostLeases ? managedHostLeases.fluxNodes : runtime.programs.fluxNodes;
    const apiServer = createServer(fluxNodeApiHandler(fluxNodesForApi));
    server = apiServer;
    await new Promise<void>((resolve, reject) => {
      apiServer.once("error", reject);
      apiServer.listen(0, "127.0.0.1", () => {
        apiServer.off("error", reject);
        resolve();
      });
    });
    const { port } = apiServer.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;

    // Isolate the loopback open-mode connection from ambient `~/.fluxiq` or `FLUXIQ_KEY`.
    const sdkConfigDir = path.join(runtime.paths.temp, "sdk-open-mode");
    await mkdir(sdkConfigDir, { recursive: true });
    const client = await NodeFluxIQ.connect({
      url,
      ...(options.settings === undefined ? {} : { settings: options.settings }),
      env: { FLUXIQ_CONFIG_DIR: sdkConfigDir },
      cwd: sdkConfigDir
    });

    const close = (): Promise<void> => {
      closePromise ??= cleanup();
      return closePromise;
    };

    const setModel = (nextModel: LocalModelConfig | undefined): void => {
      if (closePromise !== undefined) {
        throw new Error("Local FluxIQ instance is closed.");
      }
      bindLocalModel(runtime!, nextModel);
    };

    const localClient = Object.defineProperties(client, {
      dataDir: { value: dataDir, enumerable: true },
      ...(clientGatewayHost === undefined ? {} : { clientGateway: { value: clientGatewayHost.clientGateway, enumerable: true } }),
      attachClient: { value: connections.attachClient, enumerable: true },
      detachClient: { value: connections.detachClient, enumerable: true },
      listClients: { value: connections.listClients, enumerable: true },
      setModel: { value: setModel, enumerable: true },
      record: { value: connections.record, enumerable: true },
      refresh: { value: connections.refresh, enumerable: true },
      close: { value: close, enumerable: true },
      [Symbol.asyncDispose]: { value: close }
    }) as LocalFluxIQ;

    return localClient;
  } catch (error) {
    try {
      await cleanup();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "local_fluxiq.startup_failed");
    }
    throw error;
  }
}
