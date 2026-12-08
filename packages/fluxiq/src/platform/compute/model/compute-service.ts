import type {
  ComputeCloudAccount,
  ComputeEnrolmentToken,
  ComputeHost,
  ComputeHostActivity,
  ComputePool,
  ComputePoolOwner,
  ComputeProviderKind,
  ComputeResources
} from "./types.ts";

/** Whose compute a caller acts on; the route decided IAM for exactly this scope before calling. */
export type ComputeScope = ComputePoolOwner;

/** A host as the panel shows it: the record without key material, with what it holds now. */
export type ComputeHostView = Omit<ComputeHost, "publicKey" | "credentialCounter" | "tokenId"> & {
  poolName: string;
  inUse: ComputeResources;
  environmentIds: string[];
  needsUpdate: boolean;
};

export type ComputeTokenView = Omit<ComputeEnrolmentToken, "digest">;

/** Returned once, when a token is made; the token is never readable again. */
export type ComputeNewToken = { tokenId: string; token: string; expiresAtMs: number; usesLeft: number; command: string; dockerCommand: string };

export type ComputePoolDemand = {
  poolId: string;
  running: number;
  starting: number;
  waiting: number;
  hosts: number;
  hostsOnline: number;
  /** Hosts (of the pool's size, or like its largest enrolled host) that would run everything waiting; 0 when none. */
  hostsWanted: number;
  /** Plain words for a person, such as "Add 2 more compute hosts to run everything without waiting." */
  message: string | null;
};

export type ComputeDemandView = { pools: ComputePoolDemand[] };

export type ComputeCloudAccountView = Omit<ComputeCloudAccount, "sealedAccessKey"> & { hasAccessKey: boolean };

/** The start of connecting an account: where the person goes to create the role. */
export type ComputeCloudAccountStart = { cloudAccountId: string; externalId: string; templateUrl: string | null };

/**
 * What the panel's management routes call (Settings, Compute). Every mutation takes the route's
 * idempotency key as `operationId`; repeating it answers the first result.
 */
export interface ComputeService {
  listHosts(scope: ComputeScope): Promise<ComputeHostView[]>;
  hostActivity(scope: ComputeScope, hostId: string, page: { beforeMs?: number; limit: number }): Promise<ComputeHostActivity[]>;
  drainHost(scope: ComputeScope, hostId: string, draining: boolean, operationId: string): Promise<ComputeHostView>;
  /** Confirms an enrolled host's resources; a host may later report less, never more. */
  confirmHost(scope: ComputeScope, hostId: string, confirmed: ComputeResources, operationId: string): Promise<ComputeHostView>;
  updateHostAgent(scope: ComputeScope, hostId: string, operationId: string): Promise<ComputeHostView>;
  removeHost(scope: ComputeScope, hostId: string, operationId: string): Promise<void>;

  createToken(scope: ComputeScope, input: { poolId: string; uses?: number; expiresInMinutes?: number; createdBy: string; operationId: string }): Promise<ComputeNewToken>;
  listTokens(scope: ComputeScope): Promise<ComputeTokenView[]>;
  revokeToken(scope: ComputeScope, tokenId: string, operationId: string): Promise<void>;

  listPools(scope: ComputeScope): Promise<ComputePool[]>;
  savePool(scope: ComputeScope, pool: Omit<ComputePool, "source" | "owner">, operationId: string): Promise<ComputePool>;
  deletePool(scope: ComputeScope, poolId: string, operationId: string): Promise<void>;
  demand(scope: ComputeScope): Promise<ComputeDemandView>;

  listCloudAccounts(scope: ComputeScope): Promise<ComputeCloudAccountView[]>;
  startCloudAccount(scope: ComputeScope, input: { provider: ComputeProviderKind; name: string; method: "role" | "access-key"; accessKey?: { id: string; secret: string }; operationId: string }): Promise<ComputeCloudAccountStart>;
  verifyCloudAccount(scope: ComputeScope, cloudAccountId: string, input: { roleReference?: string; operationId: string }): Promise<ComputeCloudAccountView>;
  deleteCloudAccount(scope: ComputeScope, cloudAccountId: string, operationId: string): Promise<void>;
  machineTypes(scope: ComputeScope, cloudAccountId: string, region: string): Promise<{ id: string; cpus: number; memoryBytes: number }[]>;
}
