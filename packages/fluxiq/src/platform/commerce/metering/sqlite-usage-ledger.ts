import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { UsageRecords, usageRecordKey } from "./usage-records.ts";
import { CommerceUsageConflictError } from "./commerce-usage-conflict-error.ts";
import type { CommerceUsageAppendResult, CommerceUsageEvent, CommerceUsageLedger, CommerceUsageSummaryQuery, CommerceUsageSummaryRow } from "./types.ts";
import { validateCommerceUsageEvent } from "./validate-usage-event.ts";

/** Wide enough for any epoch millisecond, so the account index sorts by interval start as text. */
const START_WIDTH = 16;

/**
 * The append-only usage ledger in SQLite. An event is written once, by its id,
 * and the same write again is recognised, never repeated; nothing here updates
 * or deletes a row. Each append runs in one immediate transaction, so two
 * processes appending the same event record it once. Its kept connection
 * closes after the idle grace or by `close`; close it before removing its files.
 */
export class SQLiteCommerceUsageLedger implements CommerceUsageLedger {
  private readonly repository: SQLiteRepository;
  private readonly now: () => number;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(options: { rootDir: string; now?: () => number; connections?: SQLiteConnectionPool }) {
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: "platform.commerce.usage", connections });
    this.now = options.now ?? Date.now;
  }

  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  append(input: CommerceUsageEvent): Promise<CommerceUsageAppendResult> {
    const event = validateCommerceUsageEvent(input);
    const identity = JSON.stringify(event);
    const nowMs = this.now();
    return this.transaction(async (records) => {
      const key = usageRecordKey("event", event.eventId);
      const existing = await records.get<CommerceUsageEvent>(key);
      if (existing !== null) {
        if (JSON.stringify(existing) !== identity) throw new CommerceUsageConflictError(event.eventId);
        return { duplicate: true };
      }
      await records.insert(key, event, nowMs);
      await records.insert(accountKey(event), event, nowMs);
      return { duplicate: false };
    });
  }

  get(eventId: string): Promise<CommerceUsageEvent | null> {
    return this.transaction((records) => records.get<CommerceUsageEvent>(usageRecordKey("event", eventId)));
  }

  summarize(query: CommerceUsageSummaryQuery): Promise<CommerceUsageSummaryRow[]> {
    if (!Number.isSafeInteger(query.fromMs) || !Number.isSafeInteger(query.toMs) || query.toMs < query.fromMs) throw new TypeError("Invalid commerce usage range");
    const prefix = `${usageRecordKey("account", query.accountId)}/`;
    return this.transaction(async (records) => {
      const rows = new Map<string, CommerceUsageSummaryRow>();
      for (const event of await records.list<CommerceUsageEvent>(prefix)) {
        if (event.intervalStartMs < query.fromMs || event.intervalStartMs >= query.toMs) continue;
        const group = JSON.stringify([event.meter, event.workspaceId, event.environmentId, event.poolOwner, event.chargeable]);
        const row = rows.get(group);
        if (row === undefined) rows.set(group, { meter: event.meter, unit: event.unit, quantity: event.quantity, workspaceId: event.workspaceId, environmentId: event.environmentId, poolOwner: event.poolOwner, chargeable: event.chargeable });
        else row.quantity += event.quantity;
      }
      return [...rows.values()];
    });
  }

  private transaction<T>(operation: (records: UsageRecords) => Promise<T>): Promise<T> {
    return this.repository.transaction({}, (transaction) => operation(new UsageRecords(transaction, this.repository.tableName)));
  }
}

function accountKey(event: CommerceUsageEvent): string {
  return usageRecordKey("account", event.accountId, String(event.intervalStartMs).padStart(START_WIDTH, "0"), event.eventId);
}
