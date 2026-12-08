import { readFile } from "node:fs/promises";
import { serverSetting } from "fluxiq";
import { computeHostProtection, parseComputeRelease } from "fluxiq/platform";
import type { ComputeChannelServer, ComputeRelease, ComputeRunnerReach } from "fluxiq/platform";
import { resolveFluxIQDeploymentSettings } from "fluxiq/platform/profile";
import { startComputeChannelListener } from "./channel";
import { installComputeService } from "./compute-service-holder";
import { composeCompute } from "./compose-compute";
import type { ComputeComposition, ComputeCompositionInput } from "./compose-compute";

type Running = { composition: ComputeComposition; listener: ComputeChannelServer; timer: NodeJS.Timeout };

const state = globalThis as typeof globalThis & { __fluxiqCompute?: Promise<Running | null> | undefined; __fluxiqComputeRunning?: Running | undefined };

/** How often offline hosts, scaling and provider machines are looked at. */
const HOUSEKEEPING_EVERY_MS = 5_000;

/** Seconds a runner is given to stop when `server.environments.runner.stopSeconds` is unset, as the `docker` driver gives. */
const RUNNER_STOP_SECONDS = 20;

/**
 * Compute in this process (design section 2, L2 ruling): composed only when
 * `server.environments.driver` is `compute`, and only in the process that holds the data root, which
 * is the one that calls `start` (the web runtime's start, or the first hosted controller). It starts
 * the channel listener on `server.compute.channel.port`, the housekeeping timer, and installs the
 * management service the Settings, Compute routes use.
 */
export const computeRuntime = Object.freeze({
  /** Starts compute once per process; null when this server's driver is not `compute`. */
  start(): Promise<Running | null> {
    state.__fluxiqCompute ??= startCompute().then((running) => {
      if (running !== null) state.__fluxiqComputeRunning = running;
      return running;
    }, (error: unknown) => {
      // A failed start leaves nothing running; the next call tries again.
      state.__fluxiqCompute = undefined;
      throw error;
    });
    return state.__fluxiqCompute;
  },

  /** Whether this server runs its environments on compute hosts. */
  configured(): boolean {
    return serverSetting<string>("server.environments.driver")?.trim() === "compute";
  },

  /** The running composition, starting it when needed; throws when the driver is not `compute`. */
  async composition(): Promise<ComputeComposition> {
    const running = await computeRuntime.start();
    if (running === null) throw new Error("compute.not_configured: server.environments.driver is not \"compute\".");
    return running.composition;
  },

  /**
   * The workspace deletion cascade's compute part. Every environment of the workspace is fenced and
   * released before its profile key and archives are erased, so no save in flight can commit after.
   */
  async purgeWorkspace(workspaceId: string): Promise<void> {
    const running = await computeRuntime.start();
    if (running !== null) await running.composition.purgeWorkspace(workspaceId);
  },

  /** Stops the timer and the listener and closes the stores of a started composition; the next `start` composes again. */
  async stop(): Promise<void> {
    const running = state.__fluxiqComputeRunning;
    state.__fluxiqCompute = undefined;
    state.__fluxiqComputeRunning = undefined;
    if (running === undefined) return;
    clearInterval(running.timer);
    installComputeService(null);
    await running.listener.close();
    await running.composition.close();
  }
});

async function startCompute(): Promise<Running | null> {
  if (!computeRuntime.configured()) return null;
  const composition = await composeCompute(await inputFromSettings());
  const listener = await startComputeChannelListener(composition.channelServices);
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void composition.tick().finally(() => {
      busy = false;
    });
  }, HOUSEKEEPING_EVERY_MS);
  timer.unref();
  installComputeService(composition.service);
  return { composition, listener, timer };
}

async function inputFromSettings(): Promise<ComputeCompositionInput> {
  const settings = resolveFluxIQDeploymentSettings(process.env);
  const { getFluxIQAfterReload } = await import("../../lib/fluxiq");
  const fluxiqRoot = (await getFluxIQAfterReload()).paths.fluxiq;
  const reserve = required<{ memoryBytes: number; cpus: number }>("compute.defaultHostReserve");
  return {
    fluxiqRoot,
    profile: settings.profile,
    origin: settings.publicOrigin,
    hostProtection: computeHostProtection({ profile: settings.profile, fluxiqRoot }),
    release: await release(),
    reach: await reach(settings.publicOrigin, settings.gateway.publicUrl),
    stopTimeoutSeconds: serverSetting<number>("server.environments.runner.stopSeconds") ?? RUNNER_STOP_SECONDS,
    profileExclude: [],
    standardLimits: {
      memoryBytes: required<number>("server.compute.environment.memoryBytes"),
      cpus: required<number>("server.compute.environment.cpus"),
      diskBytes: required<number>("server.compute.environment.diskBytes")
    },
    filePools: serverSetting<ComputeCompositionInput["filePools"]>("server.compute.pools") ?? [],
    defaults: {
      hostReserve: { memoryBytes: reserve.memoryBytes, cpus: reserve.cpus, diskBytes: 0 },
      headroom: required<number>("compute.defaultHeadroom"),
      quietPeriodMinutes: required<number>("compute.defaultQuietPeriodMinutes")
    },
    enrolmentTokenMinutes: required<number>("compute.enrolmentTokenMinutes"),
    hostCredentialMinutes: required<number>("compute.hostCredentialMinutes"),
    offlineAfterMs: required<number>("compute.offlineAfterSeconds") * 1000,
    // cloud-ops composes its machine providers here once they are merged; until then no pool can grow.
    providers: () => null,
    // H2: `compute:UsePool` does not exist yet (identity-enterprise), so no environment uses a workspace-owned pool.
    grants: { mayUsePool: async () => false },
    reconcileEnvironment: async (environmentId) => {
      const { getHostedEnvironmentController } = await import("../environments/hosted");
      await (await getHostedEnvironmentController())?.reconcile(environmentId);
    },
    now: Date.now,
    log: (line) => console.info(`[compute] ${line}`)
  };
}

/** The signed images this release names, from `server.compute.release.manifestFile`; null when none is set. */
async function release(): Promise<ComputeRelease | null> {
  const file = serverSetting<string>("server.compute.release.manifestFile")?.trim();
  if (!file) return null;
  const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    throw new Error(`compute.release_missing: server.compute.release.manifestFile (${file}) could not be read (${error.code ?? "error"}).`);
  });
  try {
    return parseComputeRelease(JSON.parse(text));
  } catch (error) {
    throw new Error(`compute.release_invalid: server.compute.release.manifestFile (${file}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** How runners reach their gateway: the same settings the `docker` driver's runners use. */
async function reach(publicOrigin: string, gatewayUrl: string): Promise<ComputeRunnerReach> {
  const authorityFile = serverSetting<string>("server.environments.runner.authorityFile")?.trim();
  const resolveTo = serverSetting<string>("server.environments.runner.resolveTo")?.trim();
  let authority: string | null = null;
  if (authorityFile) {
    authority = await readFile(authorityFile, "utf8").catch((error: NodeJS.ErrnoException) => {
      throw new Error(`compute.runner_authority_missing: server.environments.runner.authorityFile (${authorityFile}) could not be read (${error.code ?? "error"}).`);
    });
    if (!authority.includes("BEGIN CERTIFICATE")) throw new Error("compute.runner_authority_invalid: server.environments.runner.authorityFile holds no certificate.");
  }
  return { publicOrigin, gatewayUrl, resolveOriginTo: resolveTo ? resolveTo : null, authority };
}

function required<T>(key: string): T {
  const value = serverSetting<T>(key);
  if (value === undefined) throw new Error(`compute.setting_unset: ${key} has no value.`);
  return value;
}
