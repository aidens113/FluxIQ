import { ComputeRefusal } from "fluxiq/platform";
import type { ComputeCloudAccountView, ComputeHostView, ComputePool, ComputeService } from "fluxiq/platform";

const RESOURCES = { memoryBytes: 8e9, cpus: 4, diskBytes: 50e9 };

/** A host view as a careless service might build it: with key material it must never let out. */
export function hostWithSecrets(hostId = "host-1"): ComputeHostView {
  return {
    hostId, poolId: "pool-a", installId: "install-1", origin: "https://panel.example.test", facts: { name: "box", os: "linux", arch: "x64", dockerVersion: "27", agentVersion: "1", reported: RESOURCES },
    confirmed: RESOURCES, connection: "online", draining: false, suspectReason: null, revokedAtMs: null, servingWorkspaceId: null, machineId: null, joinedFrom: "203.0.113.5", joinedAtMs: 1, lastSeenAtMs: 2,
    poolName: "Office", inUse: { memoryBytes: 0, cpus: 0, diskBytes: 0 }, environmentIds: [], needsUpdate: false,
    ...({ publicKey: "SECRET-PUBLIC-KEY", credentialCounter: 7, tokenId: "tok-1" } as object)
  } as ComputeHostView;
}

export const ENROLLED_POOL: ComputePool = { poolId: "pool-a", name: "Office", owner: { kind: "install" }, kind: "enrolled", source: "panel", machines: null, min: 0, max: 4, headroom: 1, quietPeriodMinutes: 10, tenancy: "shared", hostReserve: RESOURCES, allowPrivateRanges: [] };
export const FILE_POOL: ComputePool = { ...ENROLLED_POOL, poolId: "pool-file", name: "From file", source: "file" };
export const PROVISIONED_POOL: ComputePool = { ...ENROLLED_POOL, poolId: "pool-cloud", name: "Cloud", kind: "provisioned", machines: { provider: "aws", cloudAccountId: "acct-1", region: "us-east-1", machineType: "m5.large", diskBytes: 50e9, whenUnneeded: "stop" } };

export type FakeCalls = Array<{ method: string; args: unknown[] }>;

const NEW_TOKEN = {
  tokenId: "tok-9",
  token: "ONE-TIME-TOKEN",
  expiresAtMs: 99,
  command: "fluxiq compute join https://panel.example.test",
  dockerCommand: "docker run agent join https://panel.example.test",
  digest: "SECRET-DIGEST"
};

const TOKEN_VIEW = { tokenId: "tok-9", poolId: "pool-a", workspaceId: null, usesLeft: 1, expiresAtMs: 99, createdBy: "u", createdAtMs: 1, revokedAtMs: null, machineOperationId: null };

const DEMAND = { poolId: "pool-a", running: 3, starting: 0, waiting: 2, hosts: 1, hostsOnline: 1, hostsWanted: 2, message: "Add 2 more compute hosts to run everything without waiting." };

/** An account view as a careless service might build it: with a sealed key it must never let out. */
function accountWithSecrets(): ComputeCloudAccountView {
  return {
    cloudAccountId: "acct-1", owner: { kind: "install" }, provider: "aws", name: "Prod", method: "role", roleReference: null, externalId: "ext-1",
    status: "pending", verifiedAtMs: null, lastError: null, hasAccessKey: true,
    ...({ sealedAccessKey: { ciphertext: "SECRET-SEALED" } } as object)
  } as ComputeCloudAccountView;
}

/** A ComputeService that records each call and answers a repeated operation id with its first result. */
export function fakeComputeService(): { service: ComputeService; calls: FakeCalls } {
  const calls: FakeCalls = [];
  const memo = new Map<string, unknown>();
  function once<T>(operationId: string, method: string, make: () => T): T {
    const key = `${method}:${operationId}`;
    if (!memo.has(key)) memo.set(key, make());
    return memo.get(key) as T;
  }
  function note(method: string, ...args: unknown[]): void {
    calls.push({ method, args });
  }
  const service: ComputeService = {
    async listHosts(scope) {
      note("listHosts", scope);
      return [hostWithSecrets()];
    },
    async hostActivity(scope, hostId, page) {
      note("hostActivity", scope, hostId, page);
      return Array.from({ length: page.limit }, (_, index) => ({ hostId, atMs: 1000 - index, kind: "operation", detail: `Did thing ${index}`, ok: true }));
    },
    async drainHost(scope, hostId, draining, operationId) {
      note("drainHost", scope, hostId, draining, operationId);
      return once(operationId, "drain", () => ({ ...hostWithSecrets(hostId), draining }));
    },
    async confirmHost(scope, hostId, confirmed, operationId) {
      note("confirmHost", scope, hostId, confirmed, operationId);
      return hostWithSecrets(hostId);
    },
    async updateHostAgent(scope, hostId, operationId) {
      note("updateHostAgent", scope, hostId, operationId);
      return hostWithSecrets(hostId);
    },
    async removeHost(scope, hostId, operationId) {
      note("removeHost", scope, hostId, operationId);
      if (hostId === "ghost") throw new ComputeRefusal("not-found", "No such compute host.");
    },
    async createToken(scope, input) {
      note("createToken", scope, input);
      return once(input.operationId, "token", () => ({ ...NEW_TOKEN, usesLeft: input.uses ?? 1 }));
    },
    async listTokens(scope) {
      note("listTokens", scope);
      return [TOKEN_VIEW];
    },
    async revokeToken(scope, tokenId, operationId) {
      note("revokeToken", scope, tokenId, operationId);
    },
    async listPools(scope) {
      note("listPools", scope);
      return [ENROLLED_POOL, FILE_POOL, PROVISIONED_POOL];
    },
    async savePool(scope, pool, operationId) {
      note("savePool", scope, pool, operationId);
      return { ...pool, source: "panel", owner: { kind: "install" } };
    },
    async deletePool(scope, poolId, operationId) {
      note("deletePool", scope, poolId, operationId);
    },
    async demand(scope) {
      note("demand", scope);
      return { pools: [DEMAND] };
    },
    async listCloudAccounts(scope) {
      note("listCloudAccounts", scope);
      return [accountWithSecrets()];
    },
    async startCloudAccount(scope, input) {
      note("startCloudAccount", scope, { ...input, accessKey: undefined }, input.accessKey);
      return { cloudAccountId: "acct-2", externalId: "ext-2", templateUrl: "https://console.aws.example.test/template?externalId=ext-2" };
    },
    async verifyCloudAccount(scope, id, input) {
      note("verifyCloudAccount", scope, id, input);
      return accountWithSecrets();
    },
    async deleteCloudAccount(scope, id, operationId) {
      note("deleteCloudAccount", scope, id, operationId);
      if (id === "acct-busy") throw new ComputeRefusal("account-in-use", "A pool still uses that account. Drain the pool and remove its machines first.");
    },
    async machineTypes(scope, id, region) {
      note("machineTypes", scope, id, region);
      return [{ id: "m5.large", cpus: 2, memoryBytes: 8e9 }];
    }
  };
  return { service, calls };
}
