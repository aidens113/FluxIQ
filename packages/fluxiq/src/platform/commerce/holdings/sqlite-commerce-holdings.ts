import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import type { CommerceHoldings } from "../runtime/index.ts";
import { CommerceRecords, commerceRecordKey } from "../storage/index.ts";
import type { CommerceHoldingClaim, CommerceHoldingsOptions } from "./types.ts";

/**
 * Durable holdings for cloud admission's counted grants: what an account
 * holds is what the allocating engine records (`listHeld`) plus the claims
 * admitted and not settled yet, which live in SQLite rather than one
 * process's memory.
 *
 * A claim is one write transaction (`BEGIN IMMEDIATE`): it reads the
 * account's unsettled claims and then `listHeld` inside it, and records the
 * new claim before committing. Every claim and settle on the same file, from
 * any process, takes the same write lock, so two claims can never both take
 * the last unit; and a settle cannot run between a claim's two reads, so a
 * target passing from claim to engine record is counted at every instant.
 *
 * A claim stays counted until `settle` (the allocation was recorded or
 * refused), across restarts: an unsettled claim survives a crash, and the
 * same target claimed again is admitted again without counting twice.
 */
export class SQLiteCommerceHoldings implements CommerceHoldings {
  private readonly repository: SQLiteRepository;
  private readonly listHeld: CommerceHoldingsOptions["listHeld"];
  private readonly now: () => number;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(options: CommerceHoldingsOptions) {
    if (typeof options.listHeld !== "function") throw new TypeError("Commerce holdings need the engine's held targets");
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: "platform.commerce", connections });
    this.listHeld = options.listHeld;
    this.now = options.now ?? Date.now;
  }

  /** Closes the holdings' kept connection; a later operation opens and closes its own. */
  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  async claim(request: { accountId: string; targetId: string; limit: number }): Promise<boolean> {
    const { accountId, targetId, limit } = request;
    if (!identifier(accountId) || !identifier(targetId) || !Number.isSafeInteger(limit) || limit < 0) throw new TypeError("Invalid commerce holding claim");
    const nowMs = this.clock();
    return this.transaction(async (records) => {
      const held = new Set((await records.list<CommerceHoldingClaim>(claimPrefix(accountId))).map((claim) => claim.targetId));
      for (const target of await this.listHeld(accountId)) held.add(target);
      if (held.has(targetId)) return true;
      if (held.size >= limit) return false;
      await records.put(commerceRecordKey("holding", accountId, targetId), { accountId, targetId, claimedAtMs: nowMs } satisfies CommerceHoldingClaim, nowMs);
      return true;
    });
  }

  /** The target's allocation was recorded or refused: from now on the engine's record, or nothing, counts it. Repeats harmlessly. */
  async settle(accountId: string, targetId: string): Promise<void> {
    if (!identifier(accountId) || !identifier(targetId)) throw new TypeError("Invalid commerce holding settle");
    await this.transaction((records) => records.delete(commerceRecordKey("holding", accountId, targetId)));
  }

  /** The account's claims not settled yet, oldest first: what an operator inspects when a claim was never settled. */
  listClaims(accountId: string): Promise<CommerceHoldingClaim[]> {
    if (!identifier(accountId)) throw new TypeError("Invalid commerce holding account");
    return this.transaction(async (records) => (await records.list<CommerceHoldingClaim>(claimPrefix(accountId)))
      .sort((left, right) => left.claimedAtMs - right.claimedAtMs));
  }

  private clock(): number {
    const nowMs = this.now();
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Invalid commerce clock");
    return nowMs;
  }

  private transaction<T>(operation: (records: CommerceRecords) => Promise<T>): Promise<T> {
    return this.repository.transaction({}, (transaction) => operation(new CommerceRecords(transaction, this.repository.tableName)));
  }
}

function claimPrefix(accountId: string): string {
  return `${commerceRecordKey("holding", accountId)}/`;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}
