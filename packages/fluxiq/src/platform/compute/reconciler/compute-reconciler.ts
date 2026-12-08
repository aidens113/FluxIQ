import type { ComputeChannel } from "../channel/index.ts";
import type { ComputeFleetManager, ComputeMachineAccount, ComputeMachineProviders } from "../manager/index.ts";
import type { ComputeHostRegistry, ComputeMachineOperation, ComputePool } from "../model/index.ts";
import type { ComputeHostEnvironmentReport } from "../protocol/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";
import { computeMachineTags } from "./compute-machine-tags.ts";

export type ComputeReconcilerOptions = {
  store: ComputeFleetStore;
  registry: ComputeHostRegistry;
  manager: ComputeFleetManager;
  channel: Pick<ComputeChannel, "call" | "isOnline">;
  providers: ComputeMachineProviders;
  account(cloudAccountId: string): Promise<ComputeMachineAccount | null>;
  installId: string;
  /** The install's tag secret (L3). */
  tagSecret: Buffer;
  /** Mints a fresh single-use join token for a create being replayed. */
  mintJoinToken(input: { poolId: string; operationId: string }): Promise<{ tokenId: string; token: string; expiresAtMs: number }>;
  agentImage: string | null;
  joinTokenMs: number;
  /** An environment's container is gone from its host: the controller's own reconcile restarts it. */
  onCrashed(environmentId: string): Promise<void>;
  now(): number;
  log?(line: string): void;
};

/**
 * The reconciler (design section 8). It compares compute records, the provider's machines and each
 * connected host's inventory, and repairs what disagrees: a stale copy is released without saving
 * (fencing, B11), a placement whose container vanished is handed to the controller as crashed, a
 * create recorded but never made is made again under the same operation, a tagged machine of this
 * install with no record, or one that never joined, is deleted, and nothing without this install's
 * verified tags is ever touched (B15, L3). Every repair is recorded on the host's row.
 */
export class ComputeReconciler {
  constructor(private readonly options: ComputeReconcilerOptions) {}

  /** At start: a waiting or reserved placement has no live waiter in a new process, so it is dropped. */
  async atStart(): Promise<void> {
    for (const placement of await this.options.store.listPlacements()) {
      if (placement.phase !== "waiting" && placement.phase !== "reserved") continue;
      await this.options.store.swapPlacement(placement.environmentId, { epoch: placement.epoch, phase: placement.phase, hostId: placement.hostId }, null);
    }
  }

  /** A host's inventory (filtered by the channel to its own and stale environments). A full one also means it just connected. */
  async inventory(hostId: string, report: { full: boolean; environments: ComputeHostEnvironmentReport[] }): Promise<void> {
    const stale = await this.options.store.listStaleCopies(hostId);
    for (const environment of report.environments) {
      const placement = await this.options.store.getPlacement(environment.environmentId);
      const current = placement !== null && placement.hostId === hostId && placement.epoch === environment.epoch;
      if (current) continue;
      await this.options.channel.call(hostId, "environment.release", { environmentId: environment.environmentId, epoch: environment.epoch });
      await this.options.store.removeStaleCopy(hostId, environment.environmentId);
      await this.activity(hostId, "released-stale", `Released a copy of environment ${environment.environmentId} left from before it moved; it was not saved and never started.`, true);
    }
    if (!report.full) return;
    const reported = new Set(report.environments.map((environment) => environment.environmentId));
    for (const copy of stale) if (!reported.has(copy.environmentId)) await this.options.store.removeStaleCopy(hostId, copy.environmentId);
    for (const placement of await this.options.store.listPlacements({ hostId })) {
      if (placement.phase !== "running" || reported.has(placement.environmentId)) continue;
      await this.activity(hostId, "crashed", `Environment ${placement.environmentId} has no container on its host; it is started again.`, false);
      await this.options.onCrashed(placement.environmentId);
    }
    await this.options.manager.hostConnected(hostId);
  }

  /** The provider half: every provisioned pool's account, once per account. */
  async machines(): Promise<void> {
    const pools = (await this.options.manager.snapshot()).pools.filter((pool) => pool.machines !== null);
    const done = new Set<string>();
    for (const pool of pools) {
      const machines = pool.machines;
      if (machines === null || done.has(machines.cloudAccountId)) continue;
      done.add(machines.cloudAccountId);
      try {
        await this.account(pool, pools.filter((other) => other.machines?.cloudAccountId === machines.cloudAccountId));
      } catch (error) {
        this.log(`Reconciling the machines of cloud account ${machines.cloudAccountId} failed: ${message(error)}`);
      }
    }
  }

  private async account(first: ComputePool, pools: ComputePool[]): Promise<void> {
    const machines = first.machines;
    if (machines === null) return;
    const provider = this.options.providers(machines.provider);
    const account = await this.options.account(machines.cloudAccountId);
    if (provider === null || account === null) return;
    const { installId, tagSecret: secret } = this.options;
    const listed = await provider.listMachines(account, { tags: computeMachineTags.installTags(installId) });
    const poolIds = new Set(pools.map((pool) => pool.poolId));
    const operations = (await this.options.store.listMachineOperations()).filter((operation) => poolIds.has(operation.poolId));
    const hosts = await this.options.registry.listHosts();
    const now = this.options.now();
    for (const machine of listed) {
      const operationId = computeMachineTags.verified({ secret, installId, tags: machine.tags });
      if (operationId === null) {
        this.log(`Machine ${machine.machineId} carries this install's tags without a valid MAC; it is left alone.`);
        continue;
      }
      const operation = operations.find((candidate) => candidate.operationId === operationId) ?? null;
      if (operation !== null && operation.machineId !== null && operation.machineId !== machine.machineId) {
        this.log(`Machine ${machine.machineId} names operation ${operationId}, which created ${operation.machineId}; it is left alone.`);
        continue;
      }
      if (operation !== null && operation.machineId === null) {
        // Created, then Core stopped before it recorded the machine: adopt it under its own operation.
        await this.options.store.putMachineOperation({ ...operation, machineId: machine.machineId, state: "done" });
        for (const host of hosts) {
          if (host.tokenId !== operation.tokenId || host.machineId !== null) continue;
          await this.options.registry.updateHost(host.hostId, { machineId: machine.machineId });
          await this.options.manager.hostConnected(host.hostId);
        }
        continue;
      }
      if (operation === null) {
        await this.deleteMachine(first, provider, account, machine.machineId, "A machine of this install with no record was deleted.");
        continue;
      }
      if (machine.state === "terminated" || machine.state === "deleted") continue;
      const joined = hosts.some((host) => host.machineId === machine.machineId);
      if (operation.kind === "create" && !joined && operation.createdAtMs + this.options.joinTokenMs <= now) {
        await this.options.store.putMachineOperation({ ...operation, state: "failed", error: "The machine did not join: check its network." });
        await this.deleteMachine(first, provider, account, machine.machineId, "A machine that never joined was deleted; a new one replaces it if it is still needed.");
      }
    }
    const listedIds = new Set(listed.map((machine) => machine.machineId));
    // Read again: a create adopted above is done now and must not be made a second time.
    const current = (await this.options.store.listMachineOperations()).filter((operation) => poolIds.has(operation.poolId));
    for (const operation of current) {
      if (operation.kind !== "create" || operation.state !== "intended" || (operation.machineId !== null && listedIds.has(operation.machineId))) continue;
      await this.replayCreate(pools.find((pool) => pool.poolId === operation.poolId) ?? first, provider, account, operation);
    }
  }

  /** Makes a recorded create again under the same operation id (the provider is idempotent by it). */
  private async replayCreate(pool: ComputePool, provider: NonNullable<ReturnType<ComputeMachineProviders>>, account: ComputeMachineAccount, operation: ComputeMachineOperation): Promise<void> {
    const machines = pool.machines;
    if (machines === null || this.options.agentImage === null) return;
    const minted = await this.options.mintJoinToken({ poolId: pool.poolId, operationId: operation.operationId });
    const { machineId } = await provider.createMachine(account, {
      operationId: operation.operationId,
      region: machines.region,
      machineType: machines.machineType,
      diskBytes: machines.diskBytes,
      joinToken: minted.token,
      agentImage: this.options.agentImage,
      tags: computeMachineTags.tags({ secret: this.options.tagSecret, installId: this.options.installId, operationId: operation.operationId })
    });
    await this.options.store.putMachineOperation({ ...operation, machineId, state: "done", tokenId: minted.tokenId, createdAtMs: this.options.now() });
    this.log(`Made again the machine of operation ${operation.operationId} (${machineId}).`);
  }

  private async deleteMachine(pool: ComputePool, provider: NonNullable<ReturnType<ComputeMachineProviders>>, account: ComputeMachineAccount, machineId: string, why: string): Promise<void> {
    const operationId = `delete-${machineId}`;
    await this.options.store.putMachineOperation({ operationId, poolId: pool.poolId, kind: "delete", machineId, state: "intended", tokenId: null, createdAtMs: this.options.now(), error: null });
    await provider.deleteMachine(account, machineId, operationId);
    await this.options.store.putMachineOperation({ operationId, poolId: pool.poolId, kind: "delete", machineId, state: "done", tokenId: null, createdAtMs: this.options.now(), error: null });
    this.log(why);
  }

  private async activity(hostId: string, kind: string, detail: string, ok: boolean): Promise<void> {
    await this.options.registry.recordActivity({ hostId, atMs: this.options.now(), kind, detail, ok });
  }

  private log(line: string): void {
    this.options.log?.(line);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
