// The shapes the compute routes answer, as the page reads them. Money and secrets are never among them.

export type ComputeResources = { memoryBytes: number; cpus: number; diskBytes: number };

export type HostRow = {
  hostId: string;
  poolId: string;
  poolName: string;
  origin: string;
  joinedFrom: string;
  facts: { name: string; os: string; arch: string; dockerVersion: string; agentVersion: string; reported: ComputeResources };
  confirmed: ComputeResources | null;
  inUse: ComputeResources;
  connection: "joining" | "online" | "reconnecting" | "offline";
  draining: boolean;
  suspectReason: string | null;
  needsUpdate: boolean;
  environmentIds: string[];
  joinedAtMs: number;
  lastSeenAtMs: number | null;
};

export type ActivityRow = { hostId: string; atMs: number; kind: string; detail: string; ok: boolean };

export type PoolRow = {
  poolId: string;
  name: string;
  kind: "enrolled" | "provisioned";
  source: "file" | "panel";
  machines: { provider: string; cloudAccountId: string; region: string; machineType: string; diskBytes: number; whenUnneeded: "stop" | "delete" } | null;
  min: number;
  max: number;
  headroom: number;
  quietPeriodMinutes: number;
  tenancy: "one-workspace-per-host" | "shared";
  hostReserve: ComputeResources;
  allowPrivateRanges: string[];
};

export type DemandRow = { poolId: string; running: number; starting: number; waiting: number; hosts: number; hostsOnline: number; hostsWanted: number; message: string | null };

export type CloudAccountRow = { cloudAccountId: string; provider: string; name: string; method: "role" | "access-key"; externalId: string; status: "pending" | "verified" | "failed"; lastError: string | null; hasAccessKey: boolean };

export type NewToken = { tokenId: string; token: string; expiresAtMs: number; usesLeft: number; command: string; dockerCommand: string };

export type MachineType = { id: string; cpus: number; memoryBytes: number };
