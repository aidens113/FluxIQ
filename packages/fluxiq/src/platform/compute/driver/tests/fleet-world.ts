import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHostSecretKeyProtection } from "../../../custody/index.ts";
import type { EnvironmentDriverSpec } from "../../../environments/index.ts";
import { ComputeChannel } from "../../channel/index.ts";
import { ComputeCloudAccounts } from "../../cloud-accounts/index.ts";
import { ComputeChallenges, ComputeHostKey, computeEnrolmentTokens, computeHostRoutes, computeSecretDigest, enrolComputeHost, issueComputeHostCredential } from "../../credentials/index.ts";
import type { ComputeHostRouteDeps } from "../../credentials/index.ts";
import { ComputeHostAgent } from "../../host/index.ts";
import type { ComputeHostAgentOptions } from "../../host/index.ts";
import { ComputeFleetManager, ComputeFleetScaler, ComputeManagement } from "../../manager/index.ts";
import type { ComputeMachineProviders, ComputePoolGrants } from "../../manager/index.ts";
import type { ComputeHostFacts, ComputePool, ComputeResources } from "../../model/index.ts";
import { ComputePoolDirectory } from "../../pools/index.ts";
import type { ComputeInstallProfile } from "../../pools/index.ts";
import { createComputeProfiles } from "../../profiles/index.ts";
import { COMPUTE_CHANNEL_PATH, COMPUTE_STREAM_PATH } from "../../protocol/index.ts";
import { ComputeReconciler, computeMachineTags } from "../../reconciler/index.ts";
import { SQLiteComputeStore } from "../../storage/index.ts";
import { testReleaseKey, testImage } from "../../tests/compute-test-keys.ts";
import { memorySocketPair } from "../../tests/memory-socket-pair.ts";
import { TEST_FACTS, testClock } from "../../tests/test-credential-deps.ts";
import type { TestClock } from "../../tests/test-credential-deps.ts";
import { ComputeEnvironmentDriver, ComputeStartTickets, computeChannelPlacements } from "../index.ts";
import { StatefulExecutor } from "./stateful-executor.ts";

const GIB = 1024 ** 3;

/** One environment's limits in these tests: 1 GiB of memory, one CPU and 1 GiB of disk. */
export const WORLD_LIMITS: ComputeResources = Object.freeze({ memoryBytes: GIB, cpus: 1, diskBytes: GIB });

/** Room for `count` environments of `WORLD_LIMITS`, as a host reports it. */
export function roomFor(count: number): ComputeResources {
  return { memoryBytes: count * GIB, cpus: count, diskBytes: count * GIB };
}

/** An enrolled pool for these tests: no reserve, so a host's room is exactly what it reports. */
export function enrolledPool(poolId: string, change: Partial<ComputePool> = {}): ComputePool {
  return {
    poolId,
    name: poolId,
    owner: { kind: "install" },
    kind: "enrolled",
    source: "panel",
    machines: null,
    min: 0,
    max: 0,
    headroom: 0,
    quietPeriodMinutes: 1,
    tenancy: "shared",
    hostReserve: { memoryBytes: 0, cpus: 0, diskBytes: 0 },
    allowPrivateRanges: [],
    ...change
  };
}

export type WorldHost = { hostId: string; executor: StatefulExecutor; stop(): Promise<void>; run(): void };

export function waitFor(condition: () => boolean | Promise<boolean>, what: string, withinMs = 10_000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = async (): Promise<void> => {
      if (await condition()) resolve();
      else if (Date.now() - started > withinMs) reject(new Error(`never happened: ${what}`));
      else setTimeout(() => void check(), 5);
    };
    void check();
  });
}

/**
 * A whole compute fleet in one process: the real SQLite compute store, real encrypted profiles, the
 * real channel and credential routes, the manager, driver, scaler, reconciler and management service,
 * and real agents in front of stateful executor doubles, connected in memory. Time is a test clock.
 */
export async function computeFleetWorld(options: {
  pools?: ComputePool[];
  profile?: ComputeInstallProfile;
  providers?: ComputeMachineProviders;
  grants?: ComputePoolGrants;
  clock?: TestClock;
} = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "fluxiq-compute-world-"));
  const clock = options.clock ?? testClock();
  const store = new SQLiteComputeStore({ rootDir: path.join(dir, "platform", "compute"), now: clock.now });
  for (const pool of options.pools ?? []) await store.putPool(pool);
  const release = testReleaseKey();
  const runnerImage = release.sign(testImage("registry.example.org/fluxiq/runner"));
  let hostCount = 0;
  const deps: ComputeHostRouteDeps = {
    registry: store,
    challenges: new ComputeChallenges({ now: clock.now }),
    installId: "install-world",
    origin: "https://app.example.org",
    imageRepository: "registry.example.org/fluxiq",
    agentImage: release.sign(testImage("registry.example.org/fluxiq/compute-host", "b")),
    credentialMinutes: 15,
    now: clock.now,
    newHostId: () => {
      hostCount += 1;
      return `host-${hostCount}`;
    }
  };
  const hostProtection = createHostSecretKeyProtection({ profile: "local" });
  const profiles = createComputeProfiles({ dataRoot: dir, storeId: "platform.compute", hostProtection });
  const tickets = new ComputeStartTickets();
  const providers: ComputeMachineProviders = options.providers ?? (() => null);
  const pools = new ComputePoolDirectory({ records: store, filePools: [], profile: options.profile ?? "self-hosted", defaults: { hostReserve: { memoryBytes: 0, cpus: 0, diskBytes: 0 }, headroom: 0, quietPeriodMinutes: 1 } });
  const accounts = new ComputeCloudAccounts({ store, protection: hostProtection, storeId: "platform.compute", providers, pools: () => pools.list(), now: clock.now });
  const tagSecret = randomBytes(32);
  const log: string[] = [];
  const crashed: string[] = [];
  let channel: ComputeChannel | null = null;
  const live = (): ComputeChannel => {
    if (channel === null) throw new Error("no channel yet");
    return channel;
  };
  const manager = new ComputeFleetManager({
    store,
    registry: store,
    pools,
    grants: options.grants ?? { mayUsePool: async () => false },
    online: (hostId) => channel !== null && channel.isOnline(hostId),
    attest: async (host, pool) => {
      const machines = pool.machines;
      if (machines === null || host.machineId === null) return false;
      const provider = providers(machines.provider);
      const account = await accounts.reference(machines.cloudAccountId);
      return provider !== null && account !== null && provider.verifyAttestation(account, host.machineId, { hostId: host.hostId });
    },
    configure: async (host) => {
      await live().call(host.hostId, "host.configure", { runnerImage, reach: { publicOrigin: deps.origin, gatewayUrl: "wss://app.example.org/gateway", resolveOriginTo: null, authority: null }, stopTimeoutSeconds: 20, exclude: [] });
    },
    standardLimits: WORLD_LIMITS,
    offlineAfterMs: 30_000,
    now: clock.now,
    log: (line) => log.push(line)
  });
  const driver = new ComputeEnvironmentDriver({ store, registry: store, manager, channel: { isOnline: (id) => live().isOnline(id), call: (...args) => live().call(...args), exportProfile: (...args) => live().exportProfile(...args), importProfile: (...args) => live().importProfile(...args), openViewer: (...args) => live().openViewer(...args) }, profiles, tickets, now: clock.now, log: (line) => log.push(line) });
  const joinTokenMs = 60 * 60_000;
  const mintJoinToken = async (input: { poolId: string; operationId: string }) => {
    const { token, digest } = computeEnrolmentTokens.mint();
    const tokenId = `token-${randomBytes(4).toString("hex")}`;
    await store.createToken({ tokenId, digest, poolId: input.poolId, workspaceId: null, usesLeft: 1, expiresAtMs: clock.now() + joinTokenMs, createdBy: "scaler", createdAtMs: clock.now(), revokedAtMs: null, machineOperationId: input.operationId });
    return { tokenId, token, expiresAtMs: clock.now() + joinTokenMs };
  };
  const scaler = new ComputeFleetScaler({
    manager,
    store,
    registry: store,
    providers,
    account: (id) => accounts.reference(id),
    mintJoinToken,
    revokeToken: async (tokenId) => {
      await store.revokeToken(tokenId, clock.now());
    },
    machineTags: (operationId) => computeMachineTags.tags({ secret: tagSecret, installId: deps.installId, operationId }),
    agentImage: deps.agentImage?.reference ?? null,
    joinTokenMs,
    tellDrain: async (hostId, draining) => {
      if (live().isOnline(hostId)) await live().call(hostId, "host.drain", { draining });
    },
    removeHost: async (hostId) => {
      await live().revokeHost(hostId, "Its machine was deleted.");
    },
    now: clock.now,
    log: (line) => log.push(line)
  });
  const reconciler = new ComputeReconciler({
    store,
    registry: store,
    manager,
    channel: { call: (...args) => live().call(...args), isOnline: (id) => live().isOnline(id) },
    providers,
    account: (id) => accounts.reference(id),
    installId: deps.installId,
    tagSecret,
    mintJoinToken,
    agentImage: deps.agentImage?.reference ?? null,
    joinTokenMs,
    onCrashed: async (environmentId) => {
      crashed.push(environmentId);
    },
    now: clock.now,
    log: (line) => log.push(line)
  });
  const events: Promise<void>[] = [];
  channel = new ComputeChannel({
    credentials: deps,
    placements: computeChannelPlacements(store),
    enrolmentTicket: async (_hostId, environmentId, epoch) => tickets.take(environmentId, epoch),
    onEvent: (hostId, event) => {
      if (event.event === "inventory") events.push(reconciler.inventory(hostId, event.data).catch((error: unknown) => {
        log.push(`inventory failed: ${String(error)}`);
      }));
    },
    onHostRevoked: async (hostId) => {
      manager.forget(hostId);
      await store.updateHost(hostId, { draining: true });
      await driver.hostRevoked(hostId);
    },
    log: (entry) => log.push(`${entry.kind}: ${entry.detail}`)
  });
  const service = new ComputeManagement({
    store,
    registry: store,
    manager,
    scaler,
    pools,
    accounts,
    providers,
    channel: { call: (...args) => live().call(...args), isOnline: (id) => live().isOnline(id), revokeHost: (...args) => live().revokeHost(...args) },
    origin: deps.origin,
    agentImage: deps.agentImage,
    agentVersion: TEST_FACTS.agentVersion,
    enrolmentTokenMinutes: 60,
    now: clock.now
  });

  const http: ComputeHostAgentOptions["http"] = {
    get: async () => computeHostRoutes.challenge(deps),
    post: async (requestPath, body) => {
      const hostId = /^\/api\/platform\/v1\/compute\/hosts\/([^/]+)\/credential$/u.exec(requestPath)?.[1] ?? "";
      return computeHostRoutes.credential(deps, hostId, body);
    }
  };
  const dial: ComputeHostAgentOptions["dial"] = async (dialPath, headers) => {
    const credential = /^FluxIQ-Host (\S+)$/u.exec(headers["Authorization"] ?? "")?.[1] ?? "";
    const [hostEnd, coreEnd] = memorySocketPair();
    if (dialPath === COMPUTE_CHANNEL_PATH) void live().acceptControl(coreEnd, credential);
    else void live().acceptStream(coreEnd, dialPath.slice(COMPUTE_STREAM_PATH.length + 1), credential);
    return hostEnd;
  };

  const hosts = new Map<string, WorldHost>();
  const byMachine = new Map<string, WorldHost>();

  /** Joins a machine with `token` through the real enrolment and credential code, and runs its agent. */
  async function join(token: string, room: ComputeResources, name: string): Promise<WorldHost> {
    const key = ComputeHostKey.generate();
    const facts: ComputeHostFacts = { ...TEST_FACTS, name, reported: room };
    const enrolNonce = deps.challenges.issue().nonce;
    const { hostId } = await enrolComputeHost(deps, { token, publicKey: key.publicKey, facts, nonce: enrolNonce, signature: key.sign("fluxiq.compute.enrol.v1", [deps.installId, deps.origin, computeSecretDigest(token), key.publicKey, enrolNonce]) }, "test");
    const nonce = deps.challenges.issue().nonce;
    const issued = await issueComputeHostCredential(deps, { hostId, nonce, counter: 0, signature: key.sign("fluxiq.compute.credential.v1", [deps.installId, deps.origin, hostId, nonce, 0]) });
    const executor = new StatefulExecutor(room);
    const agent = new ComputeHostAgent({
      state: { hostId, installId: deps.installId, origin: deps.origin, authority: null, counter: issued.counter, imageRepository: deps.imageRepository, project: "fxc-world", releaseKeys: [release.pinned], updates: "automatic" },
      key,
      executor,
      facts: async () => facts,
      http,
      dial,
      saveCounter: async () => undefined,
      forgetKey: async () => undefined,
      sleep: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
      log: (line) => log.push(`[${name}] ${line}`)
    });
    let stopper: AbortController | null = null;
    let running: Promise<unknown> = Promise.resolve();
    const host: WorldHost = {
      hostId,
      executor,
      run: () => {
        if (stopper !== null) return;
        stopper = new AbortController();
        running = agent.run(stopper.signal);
      },
      stop: async () => {
        stopper?.abort();
        stopper = null;
        await running;
      }
    };
    hosts.set(hostId, host);
    host.run();
    return host;
  }

  /** Enrols a host into `poolId` and waits until it takes environments. */
  async function addHost(poolId: string, room: ComputeResources, name = `host-${hosts.size + 1}`): Promise<WorldHost> {
    const { token, digest } = computeEnrolmentTokens.mint();
    await store.createToken({ tokenId: `token-${randomBytes(4).toString("hex")}`, digest, poolId, workspaceId: null, usesLeft: 1, expiresAtMs: clock.now() + joinTokenMs, createdBy: "admin", createdAtMs: clock.now(), revokedAtMs: null, machineOperationId: null });
    const host = await join(token, room, name);
    await waitFor(async () => {
      const record = await store.getHost(host.hostId);
      return record !== null && manager.placeable(record, await pools.get(poolId));
    }, `${name} taking environments`);
    return host;
  }

  /** What the provider double calls when it boots a machine: a first boot joins with the machine's token. */
  async function bootMachine(machine: { machineId: string; joinToken: string | null }, room: ComputeResources): Promise<void> {
    const known = byMachine.get(machine.machineId);
    if (known !== undefined) {
      known.run();
      return;
    }
    if (machine.joinToken === null) throw new Error(`machine ${machine.machineId} has no token`);
    byMachine.set(machine.machineId, await join(machine.joinToken, room, machine.machineId));
  }

  async function haltMachine(machineId: string): Promise<void> {
    await byMachine.get(machineId)?.stop();
  }

  let environments = 0;
  /** A new environment of `workspaceId`; its spec is what the controller passes the driver. */
  function environment(workspaceId: string): EnvironmentDriverSpec {
    environments += 1;
    return { environmentId: `env-${environments}`, workspaceId, accountId: `account-${workspaceId}` };
  }

  /** As the hosted runs path does: wait for room, then the controller's allocate and start. */
  async function start(spec: EnvironmentDriverSpec, signal: AbortSignal = new AbortController().signal): Promise<void> {
    await manager.waitForRoom(spec, { signal });
    await driver.allocate(spec);
    await driver.start(spec, { takeEnrolmentTicket: () => `ticket-${spec.environmentId}` });
  }

  async function settle(): Promise<void> {
    await Promise.all(events.splice(0));
  }

  async function close(): Promise<void> {
    for (const host of hosts.values()) await host.stop();
    tagSecret.fill(0);
    await profiles.close();
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }

  return { dir, clock, store, deps, profiles, pools, accounts, manager, driver, scaler, reconciler, service, tickets, tagSecret, log, crashed, hosts, channel: live, addHost, bootMachine, haltMachine, environment, start, settle, close };
}

export type ComputeFleetWorld = Awaited<ReturnType<typeof computeFleetWorld>>;
