import type { SQLiteTransaction } from "../../../framework/persistence/repository/sqlite-repository.ts";

export const SPENDING_RECORD_KIND = "platform.commerce.spending";

/** Transaction-local JSON records of the spending table. */
export class SpendingRecords {
  constructor(private readonly transaction: SQLiteTransaction, private readonly table: string) {}

  async get<T>(id: string): Promise<T | null> {
    const row = await this.transaction.get<{ data: string }>(`SELECT data FROM ${this.table} WHERE id = ?`, [id]);
    return row === undefined ? null : JSON.parse(row.data) as T;
  }

  /** The records whose id starts with `prefix`, in id order. */
  async list<T>(prefix: string): Promise<T[]> {
    const rows = await this.transaction.all<{ data: string }>(`SELECT data FROM ${this.table} WHERE id >= ? AND id < ? ORDER BY id`, [prefix, `${prefix}\uffff`]);
    return rows.map((row) => JSON.parse(row.data) as T);
  }

  async put(id: string, value: unknown, nowMs: number): Promise<void> {
    await this.transaction.run(
      `INSERT INTO ${this.table} (id, kind, data, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at_ms = excluded.updated_at_ms`,
      [id, SPENDING_RECORD_KIND, JSON.stringify(value), nowMs, nowMs]
    );
  }

  async delete(id: string): Promise<void> {
    await this.transaction.run(`DELETE FROM ${this.table} WHERE id = ?`, [id]);
  }
}
