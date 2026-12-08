import { randomUUID } from "node:crypto";
import { recordKey } from "./record-key.ts";
import { assertIdentifier, assertLimitUsd, assertSpendingScope } from "./assert/index.ts";
import { scopeIdOf } from "./scope-id.ts";
import { SpendingLimitError } from "./limit-error.ts";
import type { SpendingRecords } from "./records.ts";
import type { SpendingStorage } from "./storage.ts";
import type { ChangeSpendingLimitInput, CreateSpendingLimitInput, RemoveSpendingLimitInput, SpendingLimit, SpendingLimitAuditEntry } from "./types.ts";

/**
 * Durable spending limits, one per company key and team or person. Every
 * change is audited (who, when, before and after) in the same write
 * transaction as the change, so a limit never changes without its record.
 */
export class SQLiteSpendingLimitStore {
  constructor(private readonly storage: SpendingStorage, private readonly now: () => number = Date.now) {}

  async createLimit(input: CreateSpendingLimitInput): Promise<SpendingLimit> {
    const workspaceId = assertIdentifier(input.workspaceId, "A workspace id");
    const keyId = assertIdentifier(input.keyId, "A key id");
    const actorUserId = assertIdentifier(input.actorUserId, "An actor");
    const scope = assertSpendingScope(input.scope);
    const monthlyLimitUsd = assertLimitUsd(input.monthlyLimitUsd);
    const nowMs = this.clock();
    return this.storage.transaction(async (records) => {
      const { kind, id } = scopeIdOf(scope);
      const slot = recordKey("limit-slot", workspaceId, keyId, kind, id);
      if (await records.get(slot) !== null) throw new SpendingLimitError("duplicate");
      const limit: SpendingLimit = { limitId: randomUUID(), workspaceId, keyId, scope, monthlyLimitUsd, createdAtMs: nowMs, createdBy: actorUserId, updatedAtMs: nowMs, updatedBy: actorUserId };
      await records.put(recordKey("limit", workspaceId, limit.limitId), limit, nowMs);
      await records.put(slot, { limitId: limit.limitId }, nowMs);
      await this.audit(records, { workspaceId, limitId: limit.limitId, action: "created", actorUserId, atMs: nowMs, before: null, after: limit });
      return limit;
    });
  }

  async changeLimit(input: ChangeSpendingLimitInput): Promise<SpendingLimit> {
    const workspaceId = assertIdentifier(input.workspaceId, "A workspace id");
    const limitId = assertIdentifier(input.limitId, "A limit id");
    const actorUserId = assertIdentifier(input.actorUserId, "An actor");
    const monthlyLimitUsd = assertLimitUsd(input.monthlyLimitUsd);
    const nowMs = this.clock();
    return this.storage.transaction(async (records) => {
      const before = await records.get<SpendingLimit>(recordKey("limit", workspaceId, limitId));
      if (before === null) throw new SpendingLimitError("not-found");
      const after: SpendingLimit = { ...before, monthlyLimitUsd, updatedAtMs: nowMs, updatedBy: actorUserId };
      await records.put(recordKey("limit", workspaceId, limitId), after, nowMs);
      await this.audit(records, { workspaceId, limitId, action: "changed", actorUserId, atMs: nowMs, before, after });
      return after;
    });
  }

  async removeLimit(input: RemoveSpendingLimitInput): Promise<SpendingLimit> {
    const workspaceId = assertIdentifier(input.workspaceId, "A workspace id");
    const limitId = assertIdentifier(input.limitId, "A limit id");
    const actorUserId = assertIdentifier(input.actorUserId, "An actor");
    const nowMs = this.clock();
    return this.storage.transaction(async (records) => {
      const before = await records.get<SpendingLimit>(recordKey("limit", workspaceId, limitId));
      if (before === null) throw new SpendingLimitError("not-found");
      const { kind, id } = scopeIdOf(before.scope);
      await records.delete(recordKey("limit", workspaceId, limitId));
      await records.delete(recordKey("limit-slot", workspaceId, before.keyId, kind, id));
      await this.audit(records, { workspaceId, limitId, action: "removed", actorUserId, atMs: nowMs, before, after: null });
      return before;
    });
  }

  listLimits(workspaceId: string): Promise<SpendingLimit[]> {
    const prefix = `${recordKey("limit", assertIdentifier(workspaceId, "A workspace id"))}/`;
    return this.storage.transaction((records) => records.list<SpendingLimit>(prefix));
  }

  /** The workspace's limit changes, newest first. */
  async listAudit(workspaceId: string): Promise<SpendingLimitAuditEntry[]> {
    const prefix = `${recordKey("limit-audit", assertIdentifier(workspaceId, "A workspace id"))}/`;
    const entries = await this.storage.transaction((records) => records.list<SpendingLimitAuditEntry>(prefix));
    return entries.reverse();
  }

  private async audit(records: SpendingRecords, entry: Omit<SpendingLimitAuditEntry, "auditId">): Promise<void> {
    // The time first, so the records list in the order the changes were made; the random tail keeps same-millisecond changes apart.
    const auditId = `${String(entry.atMs).padStart(15, "0")}-${randomUUID()}`;
    await records.put(recordKey("limit-audit", entry.workspaceId, auditId), { auditId, ...entry }, entry.atMs);
  }

  private clock(): number {
    const nowMs = this.now();
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Invalid spending clock");
    return nowMs;
  }
}
