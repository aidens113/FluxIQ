import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository, type SQLiteTransaction } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { assertProfileIds } from "./assert-profile-ids.ts";
import type { ProfilePointerCommit, ProfilePointerStore, StoredProfilePointer } from "./types.ts";

const KIND = "platform.compute.profiles";

/** The newest epoch a start announced for an environment; commits from older epochs are refused. */
type StoredProfileFence = { workspaceId: string; epoch: number };

/**
 * The current archive of each environment, in a SQLite store beside the archives
 * (`<data root>/platform/compute/profiles/global.sqlite`), so a backup of that folder holds archives and
 * pointers together. `pointer/<environment>` holds the pointer and `workspace/<workspace>/<environment>`
 * indexes it; every method is one `BEGIN IMMEDIATE` transaction, so `commit`'s compare-and-set is atomic
 * across connections and processes.
 */
export class SQLiteProfilePointerStore implements ProfilePointerStore {
  private readonly repository: SQLiteRepository;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(options: { rootDir: string; connections?: SQLiteConnectionPool }) {
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: KIND, connections });
  }

  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  async get(environmentId: string): Promise<StoredProfilePointer | null> {
    return this.transaction((rows) => rows.get<StoredProfilePointer>(pointerId(environmentId)));
  }

  async commit(input: { next: StoredProfilePointer; baseGeneration: number }): Promise<ProfilePointerCommit> {
    const { next, baseGeneration } = input;
    assertProfileIds(next.workspaceId, next.environmentId);
    if (!Number.isSafeInteger(baseGeneration) || baseGeneration < 0 || next.generation !== baseGeneration + 1) throw new TypeError("A profile commit moves exactly one generation on.");
    if (!Number.isSafeInteger(next.epoch) || next.epoch < 0) throw new TypeError("Invalid profile epoch.");
    return this.transaction(async (rows): Promise<ProfilePointerCommit> => {
      const current = await rows.get<StoredProfilePointer>(pointerId(next.environmentId));
      const fence = await rows.get<StoredProfileFence>(fenceId(next.environmentId));
      const currentGeneration = current?.generation ?? 0;
      const stale = currentGeneration !== baseGeneration || (current !== null && current.epoch > next.epoch) || (fence !== null && fence.epoch > next.epoch);
      if (stale || (current !== null && current.workspaceId !== next.workspaceId)) return { committed: false, current };
      await rows.put(pointerId(next.environmentId), next);
      await rows.put(indexId(next.workspaceId, next.environmentId), { environmentId: next.environmentId });
      return { committed: true, previous: current };
    });
  }

  async fence(workspaceId: string, environmentId: string, epoch: number): Promise<void> {
    assertProfileIds(workspaceId, environmentId);
    if (!Number.isSafeInteger(epoch) || epoch < 0) throw new TypeError("Invalid profile epoch.");
    await this.transaction(async (rows) => {
      const current = await rows.get<StoredProfileFence>(fenceId(environmentId));
      if (current !== null && current.workspaceId !== workspaceId) throw new TypeError("That environment's profile belongs to another workspace.");
      if (current !== null && current.epoch >= epoch) return;
      await rows.put(fenceId(environmentId), { workspaceId, epoch } satisfies StoredProfileFence);
      await rows.put(fenceIndexId(workspaceId, environmentId), { environmentId });
    });
  }

  async remove(workspaceId: string, environmentId: string): Promise<StoredProfilePointer | null> {
    assertProfileIds(workspaceId, environmentId);
    return this.transaction(async (rows) => {
      await rows.deleteFence(workspaceId, environmentId);
      const current = await rows.get<StoredProfilePointer>(pointerId(environmentId));
      if (current === null || current.workspaceId !== workspaceId) return null;
      await rows.delete(pointerId(environmentId));
      await rows.delete(indexId(workspaceId, environmentId));
      return current;
    });
  }

  async removeWorkspace(workspaceId: string): Promise<StoredProfilePointer[]> {
    assertProfileIds(workspaceId);
    return this.transaction(async (rows) => {
      for (const environmentId of await rows.workspaceFences(workspaceId)) await rows.deleteFence(workspaceId, environmentId);
      const removed = await rows.workspacePointers(workspaceId);
      for (const pointer of removed) {
        await rows.delete(pointerId(pointer.environmentId));
        await rows.delete(indexId(workspaceId, pointer.environmentId));
      }
      return removed;
    });
  }

  async workspaceBytes(workspaceId: string): Promise<number> {
    assertProfileIds(workspaceId);
    const pointers = await this.transaction((rows) => rows.workspacePointers(workspaceId));
    return pointers.reduce((total, pointer) => total + pointer.bytes, 0);
  }

  private transaction<T>(operation: (rows: PointerRows) => Promise<T>): Promise<T> {
    return this.repository.transaction({}, (transaction) => operation(new PointerRows(transaction, this.repository.tableName)));
  }
}

/** Transaction-local rows of the JSON table. */
class PointerRows {
  constructor(private readonly transaction: SQLiteTransaction, private readonly table: string) {}

  async get<T>(id: string): Promise<T | null> {
    const row = await this.transaction.get<{ data: string }>(`SELECT data FROM ${this.table} WHERE id = ?`, [id]);
    return row === undefined ? null : JSON.parse(row.data) as T;
  }

  async put(id: string, value: unknown): Promise<void> {
    const nowMs = Date.now();
    await this.transaction.run(
      `INSERT INTO ${this.table} (id, kind, data, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at_ms = excluded.updated_at_ms`,
      [id, KIND, JSON.stringify(value), nowMs, nowMs]
    );
  }

  async delete(id: string): Promise<void> {
    await this.transaction.run(`DELETE FROM ${this.table} WHERE id = ?`, [id]);
  }

  async deleteFence(workspaceId: string, environmentId: string): Promise<void> {
    const fence = await this.get<StoredProfileFence>(fenceId(environmentId));
    if (fence === null || fence.workspaceId !== workspaceId) return;
    await this.delete(fenceId(environmentId));
    await this.delete(fenceIndexId(workspaceId, environmentId));
  }

  async workspaceFences(workspaceId: string): Promise<string[]> {
    const prefix = `${fenceIndexId(workspaceId)}/`;
    const rows = await this.transaction.all<{ data: string }>(`SELECT data FROM ${this.table} WHERE id >= ? AND id < ? ORDER BY id`, [prefix, `${prefix}￿`]);
    return rows.map((row) => (JSON.parse(row.data) as { environmentId: string }).environmentId);
  }

  async workspacePointers(workspaceId: string): Promise<StoredProfilePointer[]> {
    const prefix = `${indexId(workspaceId)}/`;
    const rows = await this.transaction.all<{ data: string }>(`SELECT data FROM ${this.table} WHERE id >= ? AND id < ? ORDER BY id`, [prefix, `${prefix}￿`]);
    const pointers: StoredProfilePointer[] = [];
    for (const row of rows) {
      const { environmentId } = JSON.parse(row.data) as { environmentId: string };
      const pointer = await this.get<StoredProfilePointer>(pointerId(environmentId));
      if (pointer === null || pointer.workspaceId !== workspaceId) throw new Error("The profile pointer index is inconsistent.");
      pointers.push(pointer);
    }
    return pointers;
  }
}

function pointerId(environmentId: string): string {
  return `pointer/${environmentId}`;
}

function fenceId(environmentId: string): string {
  return `fence/${environmentId}`;
}

function fenceIndexId(workspaceId: string, environmentId?: string): string {
  return environmentId === undefined ? `workspace-fence/${workspaceId}` : `workspace-fence/${workspaceId}/${environmentId}`;
}

function indexId(workspaceId: string, environmentId?: string): string {
  return environmentId === undefined ? `workspace/${workspaceId}` : `workspace/${workspaceId}/${environmentId}`;
}
