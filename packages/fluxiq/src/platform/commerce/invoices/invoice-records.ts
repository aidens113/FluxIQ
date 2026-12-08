import type { SQLiteTransaction } from "../../../framework/persistence/repository/sqlite-repository.ts";

/**
 * Transaction-local records in the repository's JSON table, insert only: a
 * record is written once and the table is never updated or deleted from here,
 * so a second write under the same id fails instead of replacing the first.
 */
export class InvoiceRecords {
  constructor(private readonly transaction: SQLiteTransaction, private readonly table: string) {}

  async get<T>(id: string): Promise<T | null> {
    const row = await this.transaction.get<{ data: string }>(`SELECT data FROM ${this.table} WHERE id = ?`, [id]);
    return row === undefined ? null : JSON.parse(row.data) as T;
  }

  async list<T>(prefix: string): Promise<T[]> {
    const rows = await this.transaction.all<{ data: string }>(`SELECT data FROM ${this.table} WHERE id >= ? AND id < ? ORDER BY id`, [prefix, `${prefix}\uffff`]);
    return rows.map((row) => JSON.parse(row.data) as T);
  }

  async insert(id: string, value: unknown, nowMs: number): Promise<void> {
    await this.transaction.run(
      `INSERT INTO ${this.table} (id, kind, data, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?)`,
      [id, "platform.commerce.invoices", JSON.stringify(value), nowMs, nowMs]
    );
  }
}

export function invoiceRecordKey(kind: string, ...parts: string[]): string {
  if (parts.some((part) => typeof part !== "string" || part.length === 0 || part.trim() !== part)) throw new TypeError("Invoice record identifiers must be nonempty strings");
  return `${kind}/${parts.map(encodeURIComponent).join("/")}`;
}
