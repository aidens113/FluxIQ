import { FLUXNODE_API_BASE_PATH } from "@fluxiq/contracts/fluxnode";
import { mkdir } from "node:fs/promises";
import { loadNamedServerSettings, serverSettingsStartLine, type FluxIQ } from "../../framework/index.ts";
import { claimFluxIQDataRoot } from "../data-root-owner/index.ts";
import { initializeFluxIQServerStorage, startHeadlessServer, type HeadlessServerHandle } from "../headless/index.ts";
import { loadFluxIQHostRegistration, resolveFluxIQHostModulePath } from "../host-module/index.ts";
import type { DevArguments } from "./dev-arguments.ts";
import { openHostInstance } from "./open-host-instance.ts";
import { loadManagedHostLauncher, startManagedHosts, type FluxIQHostLauncher } from "../managed-hosts/index.ts";
import { FluxNodeHostPool } from "../../framework/automation-service/service/fluxnode/hosts/index.ts";
import { AutomationStudioHostLeaseAuthority } from "../../runtime/project-agents/host-resources/index.ts";

/**
 * How `fluxiq dev` is run. The FluxNode API it serves is always the instance's own one FluxNode
 * service (`fluxiq.programs.fluxNodes`), the one its chat runs through too; with `--hosts`, that
 * service is given the managed-host pool when the instance is built (`fluxNodeHosts`).
 */
export type RunDevOptions = {
  /** Tests and embedded hosts may supply the launcher directly. */
  launcher?: FluxIQHostLauncher;
  signal?: AbortSignal;
  onHostFailure?: (error: unknown) => void;
};

/** A running `fluxiq dev`: its server and how to stop it. */
export type DevServer = { server: HeadlessServerHandle; stop(): Promise<void> };

/**
 * `fluxiq dev`: opens the instance at the data directory with the host module
 * `FLUXIQ_HOST_MODULE` names, readies its storage, and serves it headless on
 * 127.0.0.1. Prints the gateway and API addresses; `stop` closes the listeners
 * and the instance. The settings file `--settings` or FLUXIQ_SETTINGS_FILE names is loaded before
 * anything else, so a wrong one (`ServerSettingsFileError`) starts nothing. It then claims the data directory, so it refuses
 * (`FluxIQDataRootHeldError`) while the web panel or another `fluxiq dev` serves it. It serves the
 * instance's one FluxNode service at the FluxNode API, with the managed-host pool when `--hosts`
 * asks for browsers.
 */
export async function runDev(args: DevArguments, print: (line: string) => void = console.log, options: RunDevOptions = {}): Promise<DevServer> {
  options.signal?.throwIfAborted();
  const settingsFile = loadNamedServerSettings({ flag: args.settingsFile, env: process.env });
  if (settingsFile) print(serverSettingsStartLine(settingsFile));
  await mkdir(args.dataDir, { recursive: true });
  const count = args.hosts ?? 0;
  const launcher = count > 0 ? options.launcher ?? await loadManagedHostLauncher(args.hostModule) : undefined;
  const hostPath = resolveFluxIQHostModulePath();
  const host = hostPath ? { path: hostPath, register: await loadFluxIQHostRegistration(hostPath) } : null;
  // The gateway tells a pairing client where to connect from this (`programs/_shared/runtime.ts`), as the web panel sets it.
  if (args.gatewayPort !== 0) process.env.FLUXIQ_PUBLIC_CLIENT_WS_URL ??= `ws://127.0.0.1:${args.gatewayPort}/client`;
  const claim = await claimFluxIQDataRoot(args.dataDir, {
    role: "fluxiq dev",
    onWaiting: (owner, waitMs) => print(`Checking whether ${owner ? `${owner.role} (process ${owner.pid} on ${owner.hostname})` : "the server recorded for this data directory"} is still running (up to ${Math.round(waitMs / 1000)} seconds)...`)
  });
  // Made by the instance once its gateway exists, for the domain it serves (none without one): the pool its one
  // FluxNode service runs on, which the service checks serves its domain. This server closes it after the runs drain.
  const made: { pool?: FluxNodeHostPool } = {};
  const fluxNodeHosts = count > 0 ? (parts: { gateway: FluxIQ["programs"]["clientGateway"]; automationStudio: FluxIQ["programs"]["automationStudio"]; domainId: string }) =>
    made.pool = new FluxNodeHostPool({ gateway: parts.gateway, domainId: parts.domainId, capacity: count, leaseAuthority: AutomationStudioHostLeaseAuthority.for(parts.automationStudio) }) : undefined;
  let fluxiq: FluxIQ;
  try {
    fluxiq = await openHostInstance(args.dataDir, host, { ...(fluxNodeHosts ? { fluxNodeHosts } : {}), ...(settingsFile ? { settingsFile } : {}) });
  } catch (error) {
    await claim.release();
    throw error;
  }
  const fluxNodes = fluxiq.programs.fluxNodes;
  let server: HeadlessServerHandle | undefined;
  let managed: Awaited<ReturnType<typeof startManagedHosts>> | undefined;
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> => stopping ??= (async () => {
    // The runs drain before the pool they lease browsers from closes; closing the instance later finds this done.
    const drained = await Promise.allSettled([fluxNodes.close?.()]);
    const closed = await Promise.allSettled([made.pool?.close(), managed?.close()]);
    const listeners = await Promise.allSettled([server?.close()]);
    const instance = await Promise.allSettled([fluxiq.close()]);
    // Given up only once the instance is closed, so the next server never opens it while this one still writes.
    const owner = instance[0].status === "fulfilled" ? await Promise.allSettled([claim.release()]) : [];
    const failures = [...drained, ...closed, ...listeners, ...instance, ...owner].filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
    if (failures.length) throw new AggregateError(failures.map((failure) => failure.reason), "Some engine resources could not close cleanly.");
  })();
  try {
    await initializeFluxIQServerStorage(fluxiq);
    if (count > 0 && !fluxiq.activeDomainId) throw new Error("Managed browsers require an active domain from FLUXIQ_HOST_MODULE.");
    server = await startHeadlessServer({ fluxiq, apiPort: args.apiPort, gatewayPort: args.gatewayPort, fluxNodes });
    if (launcher) managed = await startManagedHosts({ gateway: fluxiq.programs.clientGateway, launcher, count, domainId: fluxiq.activeDomainId!,
      gatewayUrl: server.gatewayUrl, coreApiUrl: server.apiUrl, dataDir: args.dataDir, headless: args.headless ?? false,
      profile: args.profileName === undefined ? { kind: "fresh" } : { kind: "named", name: args.profileName }, print,
      ...(options.signal ? { signal: options.signal } : {}),
      onFailure: (error) => {
        console.error("[FluxIQ] A managed browser could not be restored:", error);
        void stop().then(() => options.onHostFailure?.(error), (cleanup: unknown) => {
          const failure = new AggregateError([error, cleanup], "Managed host failure and engine shutdown failed.");
          console.error("[FluxIQ] Managed browser shutdown failed:", failure);
          options.onHostFailure?.(failure);
        });
      }
    });
  } catch (error) {
    try { await stop(); }
    catch (cleanup) { throw new AggregateError([error, cleanup], "Engine startup failed and cleanup was incomplete."); }
    throw error;
  }
  print("FluxIQ is serving without the web panel.");
  print(`  Gateway: ${server.gatewayUrl}`);
  print(`  API:     ${server.apiUrl}/api/programs/<program>/<endpoint>`);
  print(`  FluxNode: ${server.apiUrl}${FLUXNODE_API_BASE_PATH}`);
  print("FluxIQ accepts FluxNode calls from any program on this computer without a key. Run `fluxiq keys secure` to require one.");
  print(`  Data:    ${args.dataDir}`);
  print(`  Host:    ${host ? host.path : "none (set FLUXIQ_HOST_MODULE to serve a domain)"}`);
  print("Press Ctrl+C to stop.");
  return {
    server,
    stop
  };
}
