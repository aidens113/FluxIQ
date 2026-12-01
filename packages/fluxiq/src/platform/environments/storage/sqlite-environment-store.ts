import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { planEnvironmentIntent } from "../model/index.ts";
import type {
  EnvironmentIntent,
  EnvironmentIntentResult,
  EnvironmentObservedState,
  EnvironmentRecord,
  EnvironmentStore
} from "../model/index.ts";
import { EnvironmentRows } from "./environment-rows.ts";

/**
 * Durable dedicated-environment state, following the commerce ledger's
 * pattern: each method runs in one BEGIN IMMEDIATE transaction, so the
 * operation-id ledger, the record and its indexes commit together across
 * connections and processes. Driver calls are the controller's, outside it.
 *
 * Like the ledger, its operations share one kept connection, closed after the
 * idle grace (`SQLITE_STORE_IDLE_CLOSE_MS`) or by `close` (t1121); given
 * `connections`, it uses that pool, whose owner closes it. Close the store
 * before removing its files.
 */
export class SQLiteEnvironmentStore implements EnvironmentStore {
  private readonly repository: SQLiteRepository;
  private readonly now: () => number;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(options: { rootDir: string; now?: () => number; connections?: SQLiteConnectionPool }) {
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: "platform.environments", connections });
    this.now = options.now ?? Date.now;
  }

  /** Closes the store's kept connection; a later operation opens and closes its own. */
  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  get(environmentId: string): Promise<EnvironmentRecord | null> {
    return this.transaction((rows) => rows.getRecord(environmentId));
  }

  listAll(): Promise<EnvironmentRecord[]> {
    return this.transaction((rows) => rows.listRecords());
  }

  listByAccount(accountId: string): Promise<EnvironmentRecord[]> {
    return this.transaction((rows) => rows.listIndexed("account", accountId));
  }

  listByWorkspace(workspaceId: string): Promise<EnvironmentRecord[]> {
    return this.transaction((rows) => rows.listIndexed("workspace", workspaceId));
  }

  recordIntent(intent: EnvironmentIntent): Promise<EnvironmentIntentResult> {
    const nowMs = this.clock();
    return this.transaction(async (rows) => {
      const existing = await rows.getRecord(intent.environmentId);
      const previous = await rows.getOperation(intent.environmentId, intent.operationId);
      const plan = planEnvironmentIntent(existing, previous, intent);
      if (plan.replayed) return { record: plan.record, replayed: true };
      await rows.putRecord(plan.record, nowMs);
      await rows.putOperation(plan.operation, nowMs);
      return { record: plan.record, replayed: false };
    });
  }

  observe(environmentId: string, operationId: string, observed: EnvironmentObservedState): Promise<EnvironmentRecord | null> {
    const nowMs = this.clock();
    return this.transaction(async (rows) => {
      const current = await rows.getRecord(environmentId);
      if (current === null || current.operationId !== operationId) return current;
      const next: EnvironmentRecord = { ...current, observed };
      await rows.putRecord(next, nowMs);
      return next;
    });
  }

  purge(environmentId: string): Promise<boolean> {
    return this.transaction((rows) => rows.purge(environmentId));
  }

  private clock(): number {
    const nowMs = this.now();
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Invalid environment clock");
    return nowMs;
  }

  private transaction<T>(operation: (rows: EnvironmentRows) => Promise<T>): Promise<T> {
    return this.repository.transaction({}, (transaction) => operation(new EnvironmentRows(transaction, this.repository.tableName)));
  }
}
