import type { ComputeHost, ComputePool, ComputeProviderKind, ComputeResources } from "../model/index.ts";

/**
 * The machine provider port, as I-MACHINE-PROVIDER states it (common.md). cloud-ops writes the port
 * file in `platform/machine-providers/port.ts`; until it is merged the fleet codes against this copy of
 * the stated shape, and the composition adapts the real port to it. `account` is a reference to a
 * connection the panel holds; an adapter resolves its credentials only inside the call. Every mutation
 * is idempotent by `operationId`.
 */
export interface ComputeMachineProvider {
  readonly kind: ComputeProviderKind;
  verifyAccount(account: ComputeMachineAccount): Promise<void>;
  machineTypes(account: ComputeMachineAccount, region: string): Promise<ComputeMachineType[]>;
  createMachine(account: ComputeMachineAccount, input: {
    operationId: string;
    region: string;
    machineType: string;
    diskBytes: number;
    joinToken: string;
    agentImage: string;
    tags: Record<string, string>;
  }): Promise<{ machineId: string }>;
  startMachine(account: ComputeMachineAccount, machineId: string, operationId: string): Promise<void>;
  stopMachine(account: ComputeMachineAccount, machineId: string, operationId: string): Promise<void>;
  deleteMachine(account: ComputeMachineAccount, machineId: string, operationId: string): Promise<void>;
  listMachines(account: ComputeMachineAccount, filter: { tags: Record<string, string> }): Promise<ComputeProviderMachine[]>;
  quota(account: ComputeMachineAccount, region: string): Promise<{ machinesLeft?: number }>;
  /** Whether `evidence` is this provider's signed identity of `machineId` (M2). */
  verifyAttestation(account: ComputeMachineAccount, machineId: string, evidence: unknown): Promise<boolean>;
}

/** The reference a provider call takes: the stored connection's id; the adapter resolves its secrets. */
export type ComputeMachineAccount = { cloudAccountId: string; provider: ComputeProviderKind };

export type ComputeMachineType = { id: string; cpus: number; memoryBytes: number };

export type ComputeProviderMachine = { machineId: string; state: string; tags: Record<string, string> };

/** The provider for a kind, or null when this install has none for it. */
export type ComputeMachineProviders = (kind: ComputeProviderKind) => ComputeMachineProvider | null;

/**
 * H2: whether an environment may be placed on a workspace-owned (bring your own) pool. Only the
 * environment's owner can grant it, through `compute:UsePool` on that pool. Install pools need no grant.
 */
export type ComputePoolGrants = {
  mayUsePool(input: { workspaceId: string; accountId: string; environmentId: string; pool: ComputePool }): Promise<boolean>;
};

/**
 * M2: whether a host of a provisioned pool proved it is the machine its operation created. A host
 * that has not is never placed on.
 */
export type ComputeJoinAttestation = (host: ComputeHost, pool: ComputePool) => Promise<boolean>;

/** A host and the pool it belongs to, with the room it has free now. */
export type ComputeHostRoom = { host: ComputeHost; pool: ComputePool; free: ComputeResources };
