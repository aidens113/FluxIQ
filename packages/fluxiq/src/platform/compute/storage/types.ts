import type { ComputeSealedSecret } from "../model/index.ts";
import type {
  ComputeCloudAccount,
  ComputeMachineOperation,
  ComputePlacement,
  ComputePlacementPhase,
  ComputePool
} from "../model/index.ts";

/**
 * An environment the compute driver allocated: kept from `allocate` until `release`, whether or not
 * it is on a host. `epoch` is the newest start's, and it only goes up (fencing, M1).
 */
export type ComputeEnvironmentEntry = {
  environmentId: string;
  workspaceId: string;
  accountId: string;
  epoch: number;
  createdAtMs: number;
};

/**
 * A copy of an environment left on a host that was cut off when the environment moved on: the host
 * may report it (and only it) when it is back, and the reconciler releases it without saving.
 */
export type ComputeStaleCopy = { hostId: string; environmentId: string; epoch: number; sinceMs: number };

/** This install's compute identity: its id, sent to every host, and the sealed secret behind machine tags (L3). */
export type ComputeInstallIdentity = { installId: string; sealedSecret: ComputeSealedSecret };

/** What a placement must still be for a compare-and-set to apply; null when there must be none. */
export type ComputePlacementExpectation = { epoch: number; phase: ComputePlacementPhase; hostId: string | null } | null;

/**
 * The fleet's durable records beside the host registry: environments, placements, pools, machine
 * operations, cloud accounts, stale copies and the answers of idempotent operations. Each method is
 * one transaction. Placement decisions are made by one process (the data-root owner), so the
 * compare-and-set below guards against a crash or a late caller, never against a second manager.
 */
export interface ComputeFleetStore {
  getEnvironment(environmentId: string): Promise<ComputeEnvironmentEntry | null>;
  /** Writes the entry unless one exists; answers what is stored. */
  ensureEnvironment(entry: ComputeEnvironmentEntry): Promise<ComputeEnvironmentEntry>;
  /** Moves the entry's epoch on by one and answers the new epoch; null when there is no entry. */
  nextEpoch(environmentId: string): Promise<number | null>;
  /** Removes the entry and its placement. Stale copies stay until the reconciler has released them. */
  removeEnvironment(environmentId: string): Promise<void>;

  getPlacement(environmentId: string): Promise<ComputePlacement | null>;
  listPlacements(filter?: { hostId?: string; poolId?: string; workspaceId?: string }): Promise<ComputePlacement[]>;
  /** Writes `next` (or removes the placement when null) only while the stored one matches `expected`; false otherwise. */
  swapPlacement(environmentId: string, expected: ComputePlacementExpectation, next: ComputePlacement | null): Promise<boolean>;

  recordStaleCopy(copy: ComputeStaleCopy): Promise<void>;
  listStaleCopies(hostId: string): Promise<ComputeStaleCopy[]>;
  removeStaleCopy(hostId: string, environmentId: string): Promise<void>;

  listPools(): Promise<ComputePool[]>;
  getPool(poolId: string): Promise<ComputePool | null>;
  putPool(pool: ComputePool): Promise<void>;
  deletePool(poolId: string): Promise<boolean>;

  getMachineOperation(operationId: string): Promise<ComputeMachineOperation | null>;
  /** Writes the operation; refuses (false) a create whose id is already taken by another pool or kind. */
  putMachineOperation(operation: ComputeMachineOperation): Promise<boolean>;
  listMachineOperations(filter?: { poolId?: string }): Promise<ComputeMachineOperation[]>;

  getCloudAccount(cloudAccountId: string): Promise<ComputeCloudAccount | null>;
  listCloudAccounts(): Promise<ComputeCloudAccount[]>;
  putCloudAccount(account: ComputeCloudAccount): Promise<void>;
  deleteCloudAccount(cloudAccountId: string): Promise<boolean>;

  /** The first answer recorded for an idempotent operation, with the kind it was recorded for. */
  getAnswer(operationId: string): Promise<{ kind: string; answer: unknown } | null>;
  /** Records the answer unless one exists; answers the stored one. */
  putAnswer(operationId: string, kind: string, answer: unknown): Promise<{ kind: string; answer: unknown }>;

  /** This install's identity, made once by `create` and kept. */
  installIdentity(create: () => Promise<ComputeInstallIdentity>): Promise<ComputeInstallIdentity>;
}
