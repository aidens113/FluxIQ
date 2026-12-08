import { randomBytes } from "node:crypto";
import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import type { SecretKeyHostProtection, SecretKeyProtectedDataKey } from "../../custody/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import { assertProfileIds } from "./assert-profile-ids.ts";
import { profileKeyContext } from "./profile-key-context.ts";
import type { ProfileKeyStore, WorkspaceProfileKey } from "./types.ts";

const KIND = "platform.compute.profile-keys";
const FIRST_VERSION = 1;

type KeyRow = { workspaceId: string; currentVersion: number; versions: Record<string, SecretKeyProtectedDataKey> };

/**
 * Workspace profile keys in their own SQLite store (`<root>/global.sqlite`, the composition giving
 * `<data root>/platform/compute/profile-keys`), so it is backed up apart from the archives on its own
 * short retention (M9). Each key is 32 random bytes sealed by the install's host keyring
 * (`AesGcmSecretKeyHostProtection`), exactly as model keys are; the store never holds one in the clear.
 * Deleting a row overwrites it on disk (`secureDelete`), so a purged key does not linger in free pages.
 */
export class SQLiteProfileKeyStore implements ProfileKeyStore {
  private readonly repository: SQLiteRepository;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(private readonly options: { rootDir: string; storeId: string; hostProtection: SecretKeyHostProtection; connections?: SQLiteConnectionPool }) {
    if (typeof options.storeId !== "string" || !options.storeId) throw new TypeError("A profile key store needs its store id.");
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: KIND, connections, secureDelete: true });
  }

  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  async current(workspaceId: string): Promise<WorkspaceProfileKey> {
    assertProfileIds(workspaceId);
    const existing = await this.read(workspaceId);
    if (existing) return this.openVersion(existing, existing.currentVersion);
    const key = randomBytes(32);
    try {
      const sealed = await this.options.hostProtection.seal({ context: profileKeyContext(this.options.storeId, workspaceId, FIRST_VERSION), dataKey: key });
      const fresh: KeyRow = { workspaceId, currentVersion: FIRST_VERSION, versions: { [String(FIRST_VERSION)]: sealed } };
      // Two first saves of one workspace race here; the row written first is the workspace's key for both.
      const stored = await this.insertUnlessPresent(fresh);
      if (stored === fresh) return { version: FIRST_VERSION, key: Buffer.from(key) };
      return this.openVersion(stored, stored.currentVersion);
    } finally {
      key.fill(0);
    }
  }

  async open(workspaceId: string, version: number): Promise<Buffer> {
    assertProfileIds(workspaceId);
    const row = await this.read(workspaceId);
    if (!row) throw new ComputeRefusal("not-found", "The saved profile can no longer be opened: its workspace key was erased.");
    return (await this.openVersion(row, version)).key;
  }

  async purge(workspaceId: string): Promise<void> {
    assertProfileIds(workspaceId);
    await this.repository.delete(rowId(workspaceId));
  }

  private async openVersion(row: KeyRow, version: number): Promise<WorkspaceProfileKey> {
    const sealed = Object.hasOwn(row.versions, String(version)) ? row.versions[String(version)] : undefined;
    if (!sealed) throw new ComputeRefusal("not-found", "The saved profile can no longer be opened: its key version is gone.");
    const key = await this.options.hostProtection.open({ context: profileKeyContext(this.options.storeId, row.workspaceId, version), sealed });
    return { version, key };
  }

  private async read(workspaceId: string): Promise<KeyRow | null> {
    return this.repository.transaction({}, async (transaction) => {
      const row = await transaction.get<{ data: string }>(`SELECT data FROM ${this.repository.tableName} WHERE id = ?`, [rowId(workspaceId)]);
      return row === undefined ? null : parseRow(row.data, workspaceId);
    });
  }

  private async insertUnlessPresent(fresh: KeyRow): Promise<KeyRow> {
    const nowMs = Date.now();
    return this.repository.transaction({}, async (transaction) => {
      const row = await transaction.get<{ data: string }>(`SELECT data FROM ${this.repository.tableName} WHERE id = ?`, [rowId(fresh.workspaceId)]);
      if (row !== undefined) return parseRow(row.data, fresh.workspaceId);
      await transaction.run(
        `INSERT INTO ${this.repository.tableName} (id, kind, data, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)`,
        [rowId(fresh.workspaceId), KIND, JSON.stringify(fresh), nowMs, nowMs]
      );
      return fresh;
    });
  }
}

function rowId(workspaceId: string): string {
  return `workspace/${workspaceId}`;
}

function parseRow(data: string, workspaceId: string): KeyRow {
  const row = JSON.parse(data) as KeyRow;
  if (!row || row.workspaceId !== workspaceId || !Number.isSafeInteger(row.currentVersion) || typeof row.versions !== "object" || row.versions === null) {
    throw new Error("The workspace profile key store holds a damaged entry.");
  }
  return row;
}
