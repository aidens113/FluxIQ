import type { SQLiteTransaction } from "../../../framework/persistence/repository/sqlite-repository.ts";

/**
 * Transaction-local rows of the compute store's JSON table. A row's id is a kind and URI-encoded
 * parts (`host/<id>`, `placement/<environment>`, `activity/<host>/<time>/<n>`), so no identifier can
 * reach another's prefix, and a list is a range scan of the primary-key index.
 */
export class ComputeRows {
  /** The repository kind every compute row is written under. */
  static readonly kind = "platform.compute";

  constructor(private readonly transaction: SQLiteTransaction, private readonly table: string, private readonly nowMs: number) {}

  static key(kind: string, ...parts: string[]): string {
    if (parts.some((part) => typeof part !== "string" || part.length === 0)) throw new TypeError("Compute record identifiers must be nonempty strings.");
    return parts.length === 0 ? kind : `${kind}/${parts.map(encodeURIComponent).join("/")}`;
  }

  async get<T>(id: string): Promise<T | null> {
    const row = await this.transaction.get<{ data: string }>(`SELECT data FROM ${this.table} WHERE id = ?`, [id]);
    return row === undefined ? null : JSON.parse(row.data) as T;
  }

  /** Every row under `prefix/`, in id order. */
  async list<T>(prefix: string): Promise<T[]> {
    const rows = await this.transaction.all<{ data: string }>(`SELECT data FROM ${this.table} WHERE id >= ? AND id < ? ORDER BY id`, [`${prefix}/`, `${prefix}/￿`]);
    return rows.map((row) => JSON.parse(row.data) as T);
  }

  /** Rows under `prefix/`, newest id first, from before `beforeId` when given. */
  async listDescending<T>(prefix: string, beforeId: string | undefined, count: number): Promise<T[]> {
    const upper = beforeId ?? `${prefix}/￿`;
    const rows = await this.transaction.all<{ data: string }>(`SELECT data FROM ${this.table} WHERE id >= ? AND id < ? ORDER BY id DESC LIMIT ?`, [`${prefix}/`, upper, count]);
    return rows.map((row) => JSON.parse(row.data) as T);
  }

  async put(id: string, value: unknown): Promise<void> {
    await this.transaction.run(
      `INSERT INTO ${this.table} (id, kind, data, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at_ms = excluded.updated_at_ms`,
      [id, ComputeRows.kind, JSON.stringify(value), this.nowMs, this.nowMs]
    );
  }

  /** Writes the row only if no row has the id; false when one did. */
  async insert(id: string, value: unknown): Promise<boolean> {
    const result = await this.transaction.run(
      `INSERT INTO ${this.table} (id, kind, data, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      [id, ComputeRows.kind, JSON.stringify(value), this.nowMs, this.nowMs]
    );
    return result.changes === 1;
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.transaction.run(`DELETE FROM ${this.table} WHERE id = ?`, [id]);
    return result.changes === 1;
  }

  /** Deletes the rows under `prefix/` whose JSON number at `field` is at most `atMost`. */
  async deleteExpired(prefix: string, field: string, atMost: number): Promise<void> {
    await this.transaction.run(`DELETE FROM ${this.table} WHERE id >= ? AND id < ? AND json_extract(data, ?) <= ?`, [`${prefix}/`, `${prefix}/￿`, `$.${field}`, atMost]);
  }
}
