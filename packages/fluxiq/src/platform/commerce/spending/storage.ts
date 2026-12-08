import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { SPENDING_RECORD_KIND, SpendingRecords } from "./records.ts";

/**
 * The durable file the spending limits and the month's spend live in. Each
 * `transaction` is one BEGIN IMMEDIATE write transaction, so two callers,
 * even in separate processes, never read the same allowance and both take it.
 * Given `connections`, it uses that pool, whose owner closes it.
 */
export class SpendingStorage {
  private readonly repository: SQLiteRepository;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(options: { rootDir: string; connections?: SQLiteConnectionPool }) {
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: SPENDING_RECORD_KIND, connections });
  }

  transaction<T>(operation: (records: SpendingRecords) => Promise<T>): Promise<T> {
    return this.repository.transaction({}, (transaction) => operation(new SpendingRecords(transaction, this.repository.tableName)));
  }

  async close(): Promise<void> {
    await this.ownConnections?.close();
  }
}
