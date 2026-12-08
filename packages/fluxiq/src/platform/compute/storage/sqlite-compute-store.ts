import { randomBytes } from "node:crypto";
import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import type {
  ComputeCloudAccount,
  ComputeEnrolResult,
  ComputeEnrolmentToken,
  ComputeHost,
  ComputeHostActivity,
  ComputeHostCredential,
  ComputeHostRegistry,
  ComputeMachineOperation,
  ComputePlacement,
  ComputePool
} from "../model/index.ts";
import { ComputeRows } from "./compute-rows.ts";
import type {
  ComputeEnvironmentEntry,
  ComputeFleetStore,
  ComputeInstallIdentity,
  ComputePlacementExpectation,
  ComputeStaleCopy
} from "./types.ts";

type HostChange = Partial<Omit<ComputeHost, "hostId" | "publicKey" | "installId" | "revokedAtMs">>;
type Answer = { kind: string; answer: unknown };

const key = ComputeRows.key;
/** Width of the time part of an activity id, so ids sort by time. */
const TIME_DIGITS = 15;

/**
 * The compute store at `<data root>/platform/compute/global.sqlite`: hosts, tokens, credentials,
 * nonces and activity (the `ComputeHostRegistry` the channel uses) and the fleet's own records
 * (`ComputeFleetStore`). It follows the environment store's pattern: one JSON table, and every
 * method one `BEGIN IMMEDIATE` transaction, so a token's last use, a credential's counter and a
 * placement's compare-and-set are each atomic across connections and processes.
 */
export class SQLiteComputeStore implements ComputeHostRegistry, ComputeFleetStore {
  private readonly repository: SQLiteRepository;
  private readonly ownConnections: SQLiteConnectionPool | undefined;
  private readonly now: () => number;

  constructor(options: { rootDir: string; now?: () => number; connections?: SQLiteConnectionPool }) {
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: ComputeRows.kind, connections });
    this.now = options.now ?? Date.now;
  }

  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  // ---- Host registry --------------------------------------------------------------------------------

  createToken(token: ComputeEnrolmentToken): Promise<void> {
    return this.transaction(async (rows) => {
      if (!await rows.insert(key("token", token.tokenId), token)) throw new TypeError("That token id is taken.");
      await rows.put(key("token-digest", token.digest), { tokenId: token.tokenId });
    });
  }

  listTokens(filter: { poolId?: string; workspaceId?: string | null }): Promise<ComputeEnrolmentToken[]> {
    return this.transaction(async (rows) => (await rows.list<ComputeEnrolmentToken>("token"))
      .filter((token) => (filter.poolId === undefined || token.poolId === filter.poolId) && (filter.workspaceId === undefined || token.workspaceId === filter.workspaceId)));
  }

  revokeToken(tokenId: string, atMs: number): Promise<boolean> {
    return this.transaction(async (rows) => {
      const token = await rows.get<ComputeEnrolmentToken>(key("token", tokenId));
      if (token === null || token.revokedAtMs !== null) return false;
      await rows.put(key("token", tokenId), { ...token, revokedAtMs: atMs });
      return true;
    });
  }

  enrolHost(input: { tokenDigest: string; nowMs: number; host: Omit<ComputeHost, "poolId" | "tokenId"> }): Promise<ComputeEnrolResult> {
    return this.transaction(async (rows): Promise<ComputeEnrolResult> => {
      const pointer = await rows.get<{ tokenId: string }>(key("token-digest", input.tokenDigest));
      const token = pointer === null ? null : await rows.get<ComputeEnrolmentToken>(key("token", pointer.tokenId));
      if (token === null || token.revokedAtMs !== null || token.expiresAtMs <= input.nowMs || token.usesLeft < 1) return { ok: false, reason: "token-invalid" };
      await rows.put(key("token", token.tokenId), { ...token, usesLeft: token.usesLeft - 1 });
      // A machine Core created joins as the machine its operation recorded; its join is attested before any placement (M2).
      const operation = token.machineOperationId === null ? null : await rows.get<ComputeMachineOperation>(key("machine-op", token.machineOperationId));
      const host: ComputeHost = { ...input.host, poolId: token.poolId, tokenId: token.tokenId, machineId: operation?.machineId ?? input.host.machineId };
      if (!await rows.insert(key("host", host.hostId), host)) return { ok: false, reason: "token-invalid" };
      return { ok: true, host };
    });
  }

  getHost(hostId: string): Promise<ComputeHost | null> {
    return this.transaction((rows) => rows.get<ComputeHost>(key("host", hostId)));
  }

  listHosts(filter: { poolId?: string } = {}): Promise<ComputeHost[]> {
    return this.transaction(async (rows) => (await rows.list<ComputeHost>("host")).filter((host) => filter.poolId === undefined || host.poolId === filter.poolId));
  }

  updateHost(hostId: string, change: HostChange): Promise<ComputeHost | null> {
    return this.transaction(async (rows) => {
      const host = await rows.get<ComputeHost>(key("host", hostId));
      if (host === null) return null;
      const next: ComputeHost = { ...host, ...change, hostId: host.hostId, publicKey: host.publicKey, installId: host.installId, revokedAtMs: host.revokedAtMs };
      await rows.put(key("host", hostId), next);
      return next;
    });
  }

  revokeHost(hostId: string, atMs: number): Promise<boolean> {
    return this.transaction(async (rows) => {
      const host = await rows.get<ComputeHost>(key("host", hostId));
      if (host === null || host.revokedAtMs !== null) return false;
      await rows.put(key("host", hostId), { ...host, revokedAtMs: atMs, connection: "offline" });
      for (const credential of await rows.list<ComputeHostCredential>(key("credential", hostId))) {
        if (credential.revokedAtMs === null) await rows.put(key("credential", hostId, credential.digest), { ...credential, revokedAtMs: atMs });
      }
      return true;
    });
  }

  consumeNonce(nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean> {
    return this.transaction(async (rows) => {
      await rows.deleteExpired("nonce", "expiresAtMs", nowMs);
      return rows.insert(key("nonce", nonce), { expiresAtMs });
    });
  }

  advanceCredential(input: { expectedCounter: number; credential: ComputeHostCredential }): Promise<boolean> {
    const { credential } = input;
    return this.transaction(async (rows) => {
      const host = await rows.get<ComputeHost>(key("host", credential.hostId));
      if (host === null || host.revokedAtMs !== null || host.credentialCounter !== input.expectedCounter) return false;
      await rows.put(key("host", host.hostId), { ...host, credentialCounter: credential.counter });
      await rows.put(key("credential", host.hostId, credential.digest), credential);
      await rows.put(key("credential-digest", credential.digest), { hostId: host.hostId });
      return true;
    });
  }

  findCredential(digest: string): Promise<ComputeHostCredential | null> {
    return this.transaction(async (rows) => {
      const pointer = await rows.get<{ hostId: string }>(key("credential-digest", digest));
      return pointer === null ? null : rows.get<ComputeHostCredential>(key("credential", pointer.hostId, digest));
    });
  }

  recordActivity(entry: ComputeHostActivity): Promise<void> {
    const id = key("activity", entry.hostId, String(entry.atMs).padStart(TIME_DIGITS, "0"), randomBytes(6).toString("hex"));
    return this.transaction(async (rows) => {
      await rows.put(id, entry);
    });
  }

  /** Newest first; `beforeMs` pages back in time. */
  listActivity(hostId: string, page: { beforeMs?: number; limit: number }): Promise<ComputeHostActivity[]> {
    const before = page.beforeMs === undefined ? undefined : key("activity", hostId, String(page.beforeMs).padStart(TIME_DIGITS, "0"));
    return this.transaction((rows) => rows.listDescending<ComputeHostActivity>(key("activity", hostId), before, page.limit));
  }

  // ---- Environments and placements ------------------------------------------------------------------

  getEnvironment(environmentId: string): Promise<ComputeEnvironmentEntry | null> {
    return this.transaction((rows) => rows.get<ComputeEnvironmentEntry>(key("environment", environmentId)));
  }

  ensureEnvironment(entry: ComputeEnvironmentEntry): Promise<ComputeEnvironmentEntry> {
    return this.transaction(async (rows) => {
      const existing = await rows.get<ComputeEnvironmentEntry>(key("environment", entry.environmentId));
      if (existing !== null) return existing;
      await rows.put(key("environment", entry.environmentId), entry);
      return entry;
    });
  }

  nextEpoch(environmentId: string): Promise<number | null> {
    return this.transaction(async (rows) => {
      const entry = await rows.get<ComputeEnvironmentEntry>(key("environment", environmentId));
      if (entry === null) return null;
      const epoch = entry.epoch + 1;
      await rows.put(key("environment", environmentId), { ...entry, epoch });
      return epoch;
    });
  }

  removeEnvironment(environmentId: string): Promise<void> {
    return this.transaction(async (rows) => {
      await rows.delete(key("environment", environmentId));
      await rows.delete(key("placement", environmentId));
    });
  }

  getPlacement(environmentId: string): Promise<ComputePlacement | null> {
    return this.transaction((rows) => rows.get<ComputePlacement>(key("placement", environmentId)));
  }

  listPlacements(filter: { hostId?: string; poolId?: string; workspaceId?: string } = {}): Promise<ComputePlacement[]> {
    return this.transaction(async (rows) => (await rows.list<ComputePlacement>("placement")).filter((placement) =>
      (filter.hostId === undefined || placement.hostId === filter.hostId)
      && (filter.poolId === undefined || placement.poolId === filter.poolId)
      && (filter.workspaceId === undefined || placement.workspaceId === filter.workspaceId)));
  }

  swapPlacement(environmentId: string, expected: ComputePlacementExpectation, next: ComputePlacement | null): Promise<boolean> {
    if (next !== null && next.environmentId !== environmentId) throw new TypeError("A placement is swapped only for its own environment.");
    return this.transaction(async (rows) => {
      const current = await rows.get<ComputePlacement>(key("placement", environmentId));
      const matches = expected === null ? current === null
        : current !== null && current.epoch === expected.epoch && current.phase === expected.phase && current.hostId === expected.hostId;
      if (!matches) return false;
      if (next === null) await rows.delete(key("placement", environmentId));
      else await rows.put(key("placement", environmentId), next);
      return true;
    });
  }

  recordStaleCopy(copy: ComputeStaleCopy): Promise<void> {
    return this.transaction(async (rows) => {
      await rows.put(key("stale", copy.hostId, copy.environmentId), copy);
      await rows.put(key("stale-by-environment", copy.environmentId, copy.hostId), copy);
    });
  }

  listStaleCopies(hostId: string): Promise<ComputeStaleCopy[]> {
    return this.transaction((rows) => rows.list<ComputeStaleCopy>(key("stale", hostId)));
  }

  removeStaleCopy(hostId: string, environmentId: string): Promise<void> {
    return this.transaction(async (rows) => {
      await rows.delete(key("stale", hostId, environmentId));
      await rows.delete(key("stale-by-environment", environmentId, hostId));
    });
  }

  // ---- Pools, machines and cloud accounts -----------------------------------------------------------

  listPools(): Promise<ComputePool[]> {
    return this.transaction((rows) => rows.list<ComputePool>("pool"));
  }

  getPool(poolId: string): Promise<ComputePool | null> {
    return this.transaction((rows) => rows.get<ComputePool>(key("pool", poolId)));
  }

  putPool(pool: ComputePool): Promise<void> {
    return this.transaction((rows) => rows.put(key("pool", pool.poolId), pool));
  }

  deletePool(poolId: string): Promise<boolean> {
    return this.transaction((rows) => rows.delete(key("pool", poolId)));
  }

  getMachineOperation(operationId: string): Promise<ComputeMachineOperation | null> {
    return this.transaction((rows) => rows.get<ComputeMachineOperation>(key("machine-op", operationId)));
  }

  putMachineOperation(operation: ComputeMachineOperation): Promise<boolean> {
    return this.transaction(async (rows) => {
      const existing = await rows.get<ComputeMachineOperation>(key("machine-op", operation.operationId));
      if (existing !== null && (existing.poolId !== operation.poolId || existing.kind !== operation.kind)) return false;
      await rows.put(key("machine-op", operation.operationId), operation);
      return true;
    });
  }

  listMachineOperations(filter: { poolId?: string } = {}): Promise<ComputeMachineOperation[]> {
    return this.transaction(async (rows) => (await rows.list<ComputeMachineOperation>("machine-op")).filter((operation) => filter.poolId === undefined || operation.poolId === filter.poolId));
  }

  getCloudAccount(cloudAccountId: string): Promise<ComputeCloudAccount | null> {
    return this.transaction((rows) => rows.get<ComputeCloudAccount>(key("cloud-account", cloudAccountId)));
  }

  listCloudAccounts(): Promise<ComputeCloudAccount[]> {
    return this.transaction((rows) => rows.list<ComputeCloudAccount>("cloud-account"));
  }

  putCloudAccount(account: ComputeCloudAccount): Promise<void> {
    return this.transaction((rows) => rows.put(key("cloud-account", account.cloudAccountId), account));
  }

  deleteCloudAccount(cloudAccountId: string): Promise<boolean> {
    return this.transaction((rows) => rows.delete(key("cloud-account", cloudAccountId)));
  }

  // ---- Idempotency and identity ---------------------------------------------------------------------

  getAnswer(operationId: string): Promise<Answer | null> {
    return this.transaction((rows) => rows.get<Answer>(key("answer", operationId)));
  }

  putAnswer(operationId: string, kind: string, answer: unknown): Promise<Answer> {
    return this.transaction(async (rows) => {
      const record: Answer = { kind, answer: answer === undefined ? null : answer };
      if (await rows.insert(key("answer", operationId), record)) return record;
      const stored = await rows.get<Answer>(key("answer", operationId));
      if (stored === null) throw new Error("The answer index is inconsistent.");
      return stored;
    });
  }

  async installIdentity(create: () => Promise<ComputeInstallIdentity>): Promise<ComputeInstallIdentity> {
    const existing = await this.transaction((rows) => rows.get<ComputeInstallIdentity>(key("install")));
    if (existing !== null) return existing;
    const made = await create();
    return this.transaction(async (rows) => {
      if (await rows.insert(key("install"), made)) return made;
      const stored = await rows.get<ComputeInstallIdentity>(key("install"));
      if (stored === null) throw new Error("The install identity could not be read.");
      return stored;
    });
  }

  private transaction<T>(operation: (rows: ComputeRows) => Promise<T>): Promise<T> {
    const nowMs = this.now();
    return this.repository.transaction({}, (transaction) => operation(new ComputeRows(transaction, this.repository.tableName, nowMs)));
  }
}
