import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import {
  ComputeCloudAccounts,
  ComputeEnvironmentDriver,
  ComputeFleetManager,
  ComputeFleetScaler,
  ComputeManagement,
  ComputePoolDirectory,
  ComputeReconciler,
  ComputeStartTickets,
  SQLiteComputeStore,
  computeChannelPlacements,
  computeEnrolmentTokens,
  computeMachineTags,
  computeSealedSecrets,
  createComputeProfiles
} from "fluxiq/platform";
import type {
  ComputeEnrolmentToken,
  ComputeInstallProfile,
  ComputeMachineProviders,
  ComputePoolDefaults,
  ComputePoolGrants,
  ComputeRelease,
  ComputeResources,
  ComputeRunnerReach,
  EnvironmentDriverSpec
} from "fluxiq/platform";
import type { SecretKeyHostProtection } from "fluxiq/secret-keys";
import { provideComputeChannelServices } from "./channel";
import type { ComputeChannelServices } from "./channel";

/** Everything the compute composition is built from; `startCompute` reads it from settings, tests pass their own. */
export type ComputeCompositionInput = {
  /** The FluxIQ root (`paths.fluxiq`): the compute store lives in `platform/compute` below it. */
  fluxiqRoot: string;
  profile: ComputeInstallProfile;
  /** The public origin hosts dial and join commands name. */
  origin: string;
  hostProtection: SecretKeyHostProtection;
  /** The signed images of this release; null lets hosts join but places nothing on them. */
  release: ComputeRelease | null;
  /** How runners reach their tenant's gateway, sent to every host in `host.configure`. */
  reach: ComputeRunnerReach;
  stopTimeoutSeconds: number;
  /** Paths inside an environment's profile its export leaves out (the runner image's caches). */
  profileExclude: string[];
  standardLimits: ComputeResources;
  /** `server.compute.pools`: the pools the settings file declares. */
  filePools: ConstructorParameters<typeof ComputePoolDirectory>[0]["filePools"];
  defaults: ComputePoolDefaults;
  enrolmentTokenMinutes: number;
  hostCredentialMinutes: number;
  offlineAfterMs: number;
  /** cloud-ops' machine providers by kind; none until they are composed. */
  providers: ComputeMachineProviders;
  /** H2, `compute:UsePool` on a workspace-owned pool; deny-all until identity-enterprise provides it. */
  grants: ComputePoolGrants;
  /** Asks the environment controller to converge one environment (its container vanished, or its host was revoked). */
  reconcileEnvironment(environmentId: string): Promise<void>;
  /** Ends the gateway trust of an environment whose host was revoked; absent when the controller's enrolment is not composed here. */
  revokeEnvironmentTrust?(spec: EnvironmentDriverSpec, reason: string): Promise<void>;
  now(): number;
  log(line: string): void;
};

/** The compute composition of one data root. */
export type ComputeComposition = {
  installId: string;
  store: SQLiteComputeStore;
  manager: ComputeFleetManager;
  driver: ComputeEnvironmentDriver;
  scaler: ComputeFleetScaler;
  reconciler: ComputeReconciler;
  service: ComputeManagement;
  channelServices: ComputeChannelServices;
  /** One housekeeping pass: offline hosts, scaling, provider machines. Each part's failure is logged and the rest still run. */
  tick(): Promise<void>;
  /** The workspace deletion cascade's compute part: fence, release and unplace, then erase its profiles. */
  purgeWorkspace(workspaceId: string): Promise<void>;
  close(): Promise<void>;
};

/** Where the install's identity record names its tag secret in the keyring context. */
const TAG_SECRET_RECORD = "install-tag-secret";

/**
 * Builds compute for one data root (design section 2): the compute store, profiles in their own
 * stores, the pool directory, the fleet manager, the driver, the scaler, the reconciler, cloud
 * accounts, the management service and the channel the hosts dial. It starts nothing: `startCompute`
 * starts the listener and the housekeeping timer.
 */
export async function composeCompute(input: ComputeCompositionInput): Promise<ComputeComposition> {
  const rootDir = path.join(input.fluxiqRoot, "platform", "compute");
  const store = new SQLiteComputeStore({ rootDir, now: input.now });
  const storeId = "platform.compute";
  const identity = await store.installIdentity(async () => {
    const installId = `install-${randomUUID()}`;
    const secret = randomBytes(32);
    try {
      return { installId, sealedSecret: await computeSealedSecrets.seal(input.hostProtection, { storeId, recordId: TAG_SECRET_RECORD, plaintext: secret }) };
    } finally {
      secret.fill(0);
    }
  });
  const tagSecret = await computeSealedSecrets.open(input.hostProtection, { storeId, recordId: TAG_SECRET_RECORD, sealed: identity.sealedSecret });
  const profiles = createComputeProfiles({ dataRoot: input.fluxiqRoot, storeId, hostProtection: input.hostProtection });
  const tickets = new ComputeStartTickets();
  const pools = new ComputePoolDirectory({ records: store, filePools: input.filePools, profile: input.profile, defaults: input.defaults });
  const joinTokenMs = input.enrolmentTokenMinutes * 60_000;
  let channelServices: ComputeChannelServices | null = null;
  const channel = (): ComputeChannelServices["channel"] => {
    if (channelServices === null) throw new Error("compute.channel_unset: the compute channel is not composed yet.");
    return channelServices.channel;
  };
  const accounts: ComputeCloudAccounts = new ComputeCloudAccounts({ store, protection: input.hostProtection, storeId, providers: input.providers, pools: () => pools.list(), now: input.now });
  const release = input.release;
  const manager = new ComputeFleetManager({
    store,
    registry: store,
    pools,
    grants: input.grants,
    online: (hostId) => channelServices !== null && channel().isOnline(hostId),
    attest: async (host, pool) => {
      const machines = pool.machines;
      if (machines === null || host.machineId === null) return false;
      const provider = input.providers(machines.provider);
      const account = await accounts.reference(machines.cloudAccountId);
      if (provider === null || account === null) return false;
      return provider.verifyAttestation(account, host.machineId, { hostId: host.hostId, publicKey: host.publicKey, joinedFrom: host.joinedFrom });
    },
    configure: async (host) => {
      if (release === null) throw new Error("this release names no signed runner image (server.compute.release.manifestFile).");
      await channel().call(host.hostId, "host.configure", { runnerImage: release.runnerImage, reach: input.reach, stopTimeoutSeconds: input.stopTimeoutSeconds, exclude: input.profileExclude });
    },
    standardLimits: input.standardLimits,
    offlineAfterMs: input.offlineAfterMs,
    now: input.now,
    log: input.log
  });
  const driver = new ComputeEnvironmentDriver({ store, registry: store, manager, channel: { isOnline: (id) => channel().isOnline(id), call: (...args) => channel().call(...args), exportProfile: (...args) => channel().exportProfile(...args), importProfile: (...args) => channel().importProfile(...args), openViewer: (...args) => channel().openViewer(...args) }, profiles, tickets, now: input.now, log: input.log });
  const mintJoinToken = async (mint: { poolId: string; operationId: string }): Promise<{ tokenId: string; token: string; expiresAtMs: number }> => {
    const { token, digest } = computeEnrolmentTokens.mint();
    const now = input.now();
    const record: ComputeEnrolmentToken = { tokenId: `token-${randomUUID()}`, digest, poolId: mint.poolId, workspaceId: null, usesLeft: 1, expiresAtMs: now + joinTokenMs, createdBy: "compute-scaler", createdAtMs: now, revokedAtMs: null, machineOperationId: mint.operationId };
    await store.createToken(record);
    return { tokenId: record.tokenId, token, expiresAtMs: record.expiresAtMs };
  };
  const removeHost = async (hostId: string): Promise<void> => {
    await channel().revokeHost(hostId, "Its machine was removed when its pool shrank.");
    manager.forget(hostId);
  };
  const scaler = new ComputeFleetScaler({
    manager,
    store,
    registry: store,
    providers: input.providers,
    account: (id) => accounts.reference(id),
    mintJoinToken,
    revokeToken: async (tokenId) => {
      await store.revokeToken(tokenId, input.now());
    },
    machineTags: (operationId) => computeMachineTags.tags({ secret: tagSecret, installId: identity.installId, operationId }),
    agentImage: release?.agentImage.reference ?? null,
    joinTokenMs,
    tellDrain: async (hostId, draining) => {
      if (channel().isOnline(hostId)) await channel().call(hostId, "host.drain", { draining });
    },
    removeHost,
    now: input.now,
    log: input.log
  });
  const reconciler = new ComputeReconciler({
    store,
    registry: store,
    manager,
    channel: { call: (...args) => channel().call(...args), isOnline: (id) => channel().isOnline(id) },
    providers: input.providers,
    account: (id) => accounts.reference(id),
    installId: identity.installId,
    tagSecret,
    mintJoinToken,
    agentImage: release?.agentImage.reference ?? null,
    joinTokenMs,
    onCrashed: (environmentId) => input.reconcileEnvironment(environmentId),
    now: input.now,
    log: input.log
  });
  await reconciler.atStart();
  channelServices = provideComputeChannelServices({
    registry: store,
    installId: identity.installId,
    origin: input.origin,
    imageRepository: release?.imageRepository ?? "",
    agentImage: release?.agentImage ?? null,
    credentialMinutes: input.hostCredentialMinutes,
    placements: computeChannelPlacements(store),
    enrolmentTicket: async (_hostId, environmentId, epoch) => tickets.take(environmentId, epoch),
    onEvent: (hostId, event) => {
      const handled = event.event === "inventory"
        ? reconciler.inventory(hostId, event.data)
        : event.event === "capacity" ? reported(store, hostId, event.data.reported).then(() => manager.reschedule()) : Promise.resolve();
      handled.catch((error: unknown) => input.log(`Handling ${event.event} from host ${hostId} failed: ${message(error)}`));
    },
    onHostRevoked: async (hostId) => {
      // Before anything is started elsewhere: the host takes nothing more, even in the moment before its record is revoked.
      manager.forget(hostId);
      await store.updateHost(hostId, { draining: true });
      for (const environmentId of await driver.hostRevoked(hostId)) {
        const entry = await store.getEnvironment(environmentId);
        if (entry !== null && input.revokeEnvironmentTrust !== undefined) await input.revokeEnvironmentTrust(entry, "Its compute host was removed.");
        input.reconcileEnvironment(environmentId).catch((error: unknown) => input.log(`Starting environment ${environmentId} elsewhere failed: ${message(error)}`));
      }
    },
    newHostId: () => `host-${randomUUID()}`
  });
  const service = new ComputeManagement({
    store,
    registry: store,
    manager,
    scaler,
    pools,
    accounts,
    providers: input.providers,
    channel: { call: (...args) => channel().call(...args), isOnline: (id) => channel().isOnline(id), revokeHost: (...args) => channel().revokeHost(...args) },
    origin: input.origin,
    agentImage: release?.agentImage ?? null,
    agentVersion: release?.agentVersion ?? null,
    enrolmentTokenMinutes: input.enrolmentTokenMinutes,
    now: input.now
  });
  const step = async (name: string, work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      input.log(`Compute ${name} failed: ${message(error)}`);
    }
  };
  return {
    installId: identity.installId,
    store,
    manager,
    driver,
    scaler,
    reconciler,
    service,
    channelServices,
    tick: async () => {
      await step("offline check", () => manager.checkOffline());
      await step("scaling", () => scaler.tick());
      await step("machine reconcile", () => reconciler.machines());
    },
    purgeWorkspace: (workspaceId) => driver.purgeWorkspace(workspaceId),
    close: async () => {
      tagSecret.fill(0);
      await profiles.close();
      await store.close();
    }
  };
}

/** A host's latest report of its room: it may report less than it was confirmed for, never more is used. */
async function reported(store: SQLiteComputeStore, hostId: string, room: ComputeResources): Promise<void> {
  const host = await store.getHost(hostId);
  if (host === null) return;
  await store.updateHost(hostId, { facts: { ...host.facts, reported: room } });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
