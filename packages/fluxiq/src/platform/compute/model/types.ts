import type { Readable } from "node:stream";
import type { SecretKeyProtectedDataKey } from "../../custody/index.ts";
import type { EnvironmentDriverSpec } from "../../environments/index.ts";

/** Room in a host's units. Memory and disk in bytes, CPUs as a decimal count. */
export type ComputeResources = { memoryBytes: number; cpus: number; diskBytes: number };

/** The machine provider kinds of I-MACHINE-PROVIDER; matches cloud-ops' `MachineProvider.kind`. */
export type ComputeProviderKind = "aws" | "gcp" | "azure" | "fake";

// ---- Hosts ------------------------------------------------------------------------------------------

/** What a host's agent reports about its machine at join. Its resources are a claim until confirmed. */
export type ComputeHostFacts = {
  name: string;
  os: string;
  arch: string;
  dockerVersion: string;
  agentVersion: string;
  reported: ComputeResources;
};

/** The control connection's state; `joining` until the first channel handshake. */
export type ComputeHostConnection = "joining" | "online" | "reconnecting" | "offline";

export type ComputeHost = {
  hostId: string;
  poolId: string;
  /** The install this host joined and the origin it dialled; both are in every signed text (L1). */
  installId: string;
  origin: string;
  /** Canonical base64url Ed25519 SPKI DER. The private key never leaves the host. */
  publicKey: string;
  facts: ComputeHostFacts;
  /** Provisioned: the machine type's; enrolled: what an admin confirmed. A host may report less, never more. */
  confirmed: ComputeResources | null;
  connection: ComputeHostConnection;
  draining: boolean;
  /** Set when the host must join again (a second connection, a stale credential counter). */
  suspectReason: string | null;
  revokedAtMs: number | null;
  /** The workspace a host of a one-workspace-per-host pool serves now; null while it holds nothing. */
  servingWorkspaceId: string | null;
  /** The provider machine behind a provisioned host. */
  machineId: string | null;
  joinedFrom: string;
  joinedAtMs: number;
  lastSeenAtMs: number | null;
  /** Monotonic, returned by the agent on each renewal (M6). */
  credentialCounter: number;
  /** The enrolment token it joined with (its id, never the token). */
  tokenId: string;
};

/** One stored enrolment token. Only the SHA-256 of the token is kept. */
export type ComputeEnrolmentToken = {
  tokenId: string;
  digest: string;
  poolId: string;
  /** Set when the token joins a workspace's own (bring-your-own) pool. */
  workspaceId: string | null;
  usesLeft: number;
  expiresAtMs: number;
  createdBy: string;
  createdAtMs: number;
  revokedAtMs: number | null;
  /** For a machine Core creates: the operation the token was minted for; its join must be attested (M2). */
  machineOperationId: string | null;
};

/** One host credential; only its digest is kept. Every use is also signed with the host's key. */
export type ComputeHostCredential = {
  digest: string;
  hostId: string;
  counter: number;
  issuedAtMs: number;
  expiresAtMs: number;
  revokedAtMs: number | null;
};

/** One line of a host's activity: operations sent to it and the reconciler's repairs. */
export type ComputeHostActivity = {
  hostId: string;
  atMs: number;
  kind: string;
  /** Plain words for a person; never a token, key, credential or ticket. */
  detail: string;
  ok: boolean;
};

// ---- Pools ------------------------------------------------------------------------------------------

export type ComputePoolOwner = { kind: "install" } | { kind: "workspace"; workspaceId: string };
export type ComputePoolTenancy = "one-workspace-per-host" | "shared";

/** How Core grows a provisioned pool. */
export type ComputePoolMachines = {
  provider: ComputeProviderKind;
  cloudAccountId: string;
  region: string;
  machineType: string;
  diskBytes: number;
  whenUnneeded: "stop" | "delete";
};

export type ComputePool = {
  poolId: string;
  name: string;
  owner: ComputePoolOwner;
  kind: "enrolled" | "provisioned";
  /** `file` pools come from the self-host file and are read-only in the panel. */
  source: "file" | "panel";
  machines: ComputePoolMachines | null;
  min: number;
  max: number;
  /** Spare room kept free, in environments of the install's standard limits. */
  headroom: number;
  quietPeriodMinutes: number;
  tenancy: ComputePoolTenancy;
  /** Kept back on every host of the pool for its own system. */
  hostReserve: ComputeResources;
  /** Private address ranges this pool's environments may reach on purpose; empty by default. */
  allowPrivateRanges: string[];
};

// ---- Environments on hosts --------------------------------------------------------------------------

export type ComputePlacementPhase = "waiting" | "reserved" | "starting" | "running" | "saving" | "lost";

/** Where one environment is, or is waiting to be. The epoch increases on every start (fencing). */
export type ComputePlacement = {
  environmentId: string;
  workspaceId: string;
  accountId: string;
  hostId: string | null;
  poolId: string | null;
  epoch: number;
  limits: ComputeResources;
  phase: ComputePlacementPhase;
  sinceMs: number;
};

/** What a waiting start shows the person (I-CAPACITY, I-RUN wording lives with the caller). */
export type ComputeStartStatus = "waiting-for-room" | "starting-machine" | "placed";

/** Whether an environment of these limits can run in its workspace's pools. */
export type ComputeFit = "now" | "later" | "never";

export type ComputeEnvironmentPlacement = {
  poolId: string;
  poolOwner: "install" | "workspace";
  hostId: string | null;
};

/**
 * The fleet manager's face to hosted-runs and commerce (D1, D10). `waitForRoom` reserves room (or a
 * machine being started for it) and resolves once the reservation can start; it is called before
 * `EnvironmentController.start`, never inside a driver call. Aborting `signal` drops the reservation.
 */
export interface ComputeRoom {
  waitForRoom(spec: EnvironmentDriverSpec, options: { signal: AbortSignal; onStatus?: (status: ComputeStartStatus) => void }): Promise<void>;
  fits(spec: EnvironmentDriverSpec): Promise<ComputeFit>;
  environmentPlacement(environmentId: string): Promise<ComputeEnvironmentPlacement | undefined>;
  /** "Your compute host is offline" when its host is not connected. */
  hostState(environmentId: string): Promise<"online" | "host-offline" | "not-placed">;
}

// ---- Machines Core creates --------------------------------------------------------------------------

export type ComputeMachineOperation = {
  operationId: string;
  poolId: string;
  kind: "create" | "start" | "stop" | "delete";
  machineId: string | null;
  state: "intended" | "done" | "failed";
  /** The token minted for a create, by id. */
  tokenId: string | null;
  createdAtMs: number;
  error: string | null;
};

// ---- Cloud accounts (I-CLOUD-ACCOUNT, panel half) ---------------------------------------------------

/** A secret encrypted with its own data key, which the install keyring seals; never returned by a read. */
export type ComputeSealedSecret = { dataKey: SecretKeyProtectedDataKey; ciphertext: string; iv: string; tag: string };

export type ComputeCloudAccount = {
  cloudAccountId: string;
  owner: ComputePoolOwner;
  provider: ComputeProviderKind;
  name: string;
  method: "role" | "access-key";
  /** The role's identifier for `role`; null for `access-key`. */
  roleReference: string | null;
  /** Random per connection; shown in the one-click template. */
  externalId: string;
  sealedAccessKey: ComputeSealedSecret | null;
  status: "pending" | "verified" | "failed";
  verifiedAtMs: number | null;
  lastError: string | null;
};

// ---- Profiles ---------------------------------------------------------------------------------------

export type ComputeProfilePointer = { generation: number; epoch: number; bytes: number };

/**
 * Saved environment profiles (design section 6), encrypted in Core with the workspace's profile key.
 * `save` commits only if the pointer still has `baseGeneration` and no newer epoch (compare-and-set).
 */
export interface ComputeProfiles {
  save(input: { workspaceId: string; environmentId: string; epoch: number; baseGeneration: number; source: Readable; maxBytes: number }): Promise<ComputeProfilePointer>;
  /** The authenticated plaintext of the current generation, or undefined when nothing was saved yet. The stream errors on any authentication failure. */
  restore(input: { workspaceId: string; environmentId: string; signal: AbortSignal }): Promise<{ pointer: ComputeProfilePointer; source: Readable } | undefined>;
  /**
   * Called by every start before its environment runs under `epoch`: from then on no save from an
   * older epoch commits, even when the newer start has not saved yet (fencing, M1).
   */
  fence(workspaceId: string, environmentId: string, epoch: number): Promise<void>;
  current(environmentId: string): Promise<ComputeProfilePointer | null>;
  remove(workspaceId: string, environmentId: string): Promise<void>;
  /** Deletes the workspace's profile key first, then its archives. */
  purgeWorkspace(workspaceId: string): Promise<void>;
  workspaceBytes(workspaceId: string): Promise<number>;
}
