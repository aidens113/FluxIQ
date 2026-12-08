import { randomUUID } from "node:crypto";
import { recordKey } from "./record-key.ts";
import { assertIdentifier, assertSpendingMonth } from "./assert/index.ts";
import { callScopes } from "./call-scopes.ts";
import { fromMicroUsd } from "./from-micro-usd.ts";
import { toMicroUsd } from "./micro-usd.ts";
import { scopeIdOf } from "./scope-id.ts";
import type { SpendReservation } from "./spend-reservation.ts";
import type { SpendTotal } from "./spend-total.ts";
import { spendingMonthOf } from "./utc-month.ts";
import type { SpendingRecords } from "./records.ts";
import type { SpendingStorage } from "./storage.ts";
import type { ModelSpendAuthorization, ModelSpendDecision, ModelSpendRecord, SpendingLimit, SpendingLimitStatus, TeamSpend } from "./types.ts";

/** How long a call's held allowance lasts when nothing settles it (a caller that died mid-call must not hold the allowance forever). */
export const SPEND_RESERVATION_LIFETIME_MS = 30 * 60_000;

/**
 * Decides whether a model call may start under the workspace's spending
 * limits, and records what it cost. Months are UTC calendar months. A team
 * limit counts every member of the team, a person limit that person, and the
 * limit with the least allowance left decides. The check and the hold on the
 * allowance happen in one write transaction, so two calls racing for the last
 * of an allowance cannot both pass; `record` settles the hold to the actual
 * figure. Figures are kept in millionths of a dollar.
 */
export class SQLiteModelSpendAuthority {
  constructor(
    private readonly storage: SpendingStorage,
    private readonly options: { now?: () => number; reservationLifetimeMs?: number } = {}
  ) {}

  async authorize(input: ModelSpendAuthorization): Promise<ModelSpendDecision> {
    const workspaceId = assertIdentifier(input.workspaceId, "A workspace id");
    const keyId = assertIdentifier(input.keyId, "A key id");
    const scopes = callScopes(input.userId, input.teamIds);
    const estimatedMicro = toMicroUsd(input.estimatedUsd, "The estimate");
    const nowMs = this.clock();
    const month = spendingMonthOf(nowMs);
    return this.storage.transaction(async (records) => {
      await this.releaseExpired(records, workspaceId, nowMs);
      const limits = (await records.list<SpendingLimit>(`${recordKey("limit", workspaceId)}/`)).filter((limit) => limit.keyId === keyId && scopes.some((scope) => scope.kind === limit.scope.kind && scope.id === scopeIdOf(limit.scope).id));
      let tightest: { limitId: string; remaining: number } | undefined;
      for (const limit of limits) {
        const { kind, id } = scopeIdOf(limit.scope);
        const total = await records.get<SpendTotal>(totalKey(workspaceId, month, keyId, kind, id));
        const used = (total?.settledMicro ?? 0) + (total?.reservedMicro ?? 0);
        const limitMicro = toMicroUsd(limit.monthlyLimitUsd, "The limit");
        const remaining = limitMicro - used - estimatedMicro;
        if ((remaining < 0 || used >= limitMicro) && (tightest === undefined || remaining < tightest.remaining)) tightest = { limitId: limit.limitId, remaining };
      }
      if (tightest !== undefined) return { allowed: false, reason: "limit-reached", limitId: tightest.limitId };
      const reservation: SpendReservation = { reservationId: randomUUID(), workspaceId, month, keyId, scopes, estimatedMicro, atMs: nowMs };
      await records.put(recordKey("reservation", workspaceId, reservation.reservationId), reservation, nowMs);
      await this.addTotals(records, reservation, { reserved: estimatedMicro, settled: 0 }, nowMs);
      return { allowed: true, reservationId: reservation.reservationId };
    });
  }

  /** Settles the call: the allowance held for it becomes what it actually cost. A call with no hold (or whose hold expired) adds its cost to the month it is recorded in. */
  async record(input: ModelSpendRecord): Promise<void> {
    const workspaceId = assertIdentifier(input.workspaceId, "A workspace id");
    const keyId = assertIdentifier(input.keyId, "A key id");
    const actualMicro = toMicroUsd(input.actualUsd, "The cost");
    const nowMs = this.clock();
    await this.storage.transaction(async (records) => {
      const held = input.reservationId === undefined ? null : await records.get<SpendReservation>(recordKey("reservation", workspaceId, assertIdentifier(input.reservationId, "A reservation id")));
      if (held !== null) {
        if (held.keyId !== keyId) throw new TypeError("The reservation was made for another key");
        await records.delete(recordKey("reservation", workspaceId, held.reservationId));
        await this.addTotals(records, held, { reserved: -held.estimatedMicro, settled: actualMicro }, nowMs);
      } else {
        const fresh: SpendReservation = { reservationId: "unreserved", workspaceId, month: spendingMonthOf(nowMs), keyId, scopes: callScopes(input.userId, input.teamIds), estimatedMicro: 0, atMs: nowMs };
        await this.addTotals(records, fresh, { reserved: 0, settled: actualMicro }, nowMs);
      }
      // One line per settled call, so a month's spend can be traced to its run and project.
      const month = held?.month ?? spendingMonthOf(nowMs);
      await records.put(recordKey("entry", workspaceId, month, `${String(nowMs).padStart(15, "0")}-${randomUUID()}`), { keyId, userId: input.userId, teamIds: [...input.teamIds], actualMicro, runId: input.runId ?? null, projectId: input.projectId ?? null, atMs: nowMs }, nowMs);
    });
  }

  /** Gives back the allowance held for a call that was never made. */
  async release(workspaceId: string, reservationId: string): Promise<void> {
    const nowMs = this.clock();
    await this.storage.transaction(async (records) => {
      const key = recordKey("reservation", assertIdentifier(workspaceId, "A workspace id"), assertIdentifier(reservationId, "A reservation id"));
      const held = await records.get<SpendReservation>(key);
      if (held === null) return;
      await records.delete(key);
      await this.addTotals(records, held, { reserved: -held.estimatedMicro, settled: 0 }, nowMs);
    });
  }

  /** Each team's spend in a month, summed over the workspace's keys, for chargeback. People in no team are the `teamId: null` line. Someone in several teams counts in each. */
  async summarizeByTeam(workspaceId: string, month: string): Promise<TeamSpend[]> {
    const prefix = `${recordKey("total", assertIdentifier(workspaceId, "A workspace id"), assertSpendingMonth(month))}/`;
    const rows = await this.storage.transaction((records) => records.list<SpendTotal & { kind: string; id: string }>(prefix));
    const byTeam = new Map<string | null, { settled: number; reserved: number }>();
    for (const row of rows) {
      if (row.kind !== "team" && row.kind !== "unteamed") continue;
      const teamId = row.kind === "team" ? row.id : null;
      const sum = byTeam.get(teamId) ?? { settled: 0, reserved: 0 };
      sum.settled += row.settledMicro;
      sum.reserved += row.reservedMicro;
      byTeam.set(teamId, sum);
    }
    return [...byTeam].map(([teamId, sum]) => ({ teamId, settledUsd: fromMicroUsd(sum.settled), reservedUsd: fromMicroUsd(sum.reserved) })).sort((a, b) => b.settledUsd - a.settledUsd || String(a.teamId).localeCompare(String(b.teamId)));
  }

  /** Every limit of the workspace with what it has counted in a month. */
  async limitStatus(workspaceId: string, month: string): Promise<SpendingLimitStatus[]> {
    assertSpendingMonth(month);
    return this.storage.transaction(async (records) => {
      const limits = await records.list<SpendingLimit>(`${recordKey("limit", assertIdentifier(workspaceId, "A workspace id"))}/`);
      const statuses: SpendingLimitStatus[] = [];
      for (const limit of limits) {
        const { kind, id } = scopeIdOf(limit.scope);
        const total = await records.get<SpendTotal>(totalKey(limit.workspaceId, month, limit.keyId, kind, id));
        statuses.push({ limit, month, usedUsd: fromMicroUsd((total?.settledMicro ?? 0) + (total?.reservedMicro ?? 0)) });
      }
      return statuses;
    });
  }

  private async addTotals(records: SpendingRecords, reservation: SpendReservation, change: { reserved: number; settled: number }, nowMs: number): Promise<void> {
    for (const scope of reservation.scopes) {
      const key = totalKey(reservation.workspaceId, reservation.month, reservation.keyId, scope.kind, scope.id);
      const current = (await records.get<SpendTotal & { kind: string; id: string }>(key)) ?? { settledMicro: 0, reservedMicro: 0, kind: scope.kind, id: scope.id };
      await records.put(key, { ...current, settledMicro: current.settledMicro + change.settled, reservedMicro: Math.max(0, current.reservedMicro + change.reserved) }, nowMs);
    }
  }

  private async releaseExpired(records: SpendingRecords, workspaceId: string, nowMs: number): Promise<void> {
    const lifetime = this.options.reservationLifetimeMs ?? SPEND_RESERVATION_LIFETIME_MS;
    for (const held of await records.list<SpendReservation>(`${recordKey("reservation", workspaceId)}/`)) {
      if (nowMs - held.atMs < lifetime) continue;
      await records.delete(recordKey("reservation", workspaceId, held.reservationId));
      await this.addTotals(records, held, { reserved: -held.estimatedMicro, settled: 0 }, nowMs);
    }
  }

  private clock(): number {
    const nowMs = (this.options.now ?? Date.now)();
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("Invalid spending clock");
    return nowMs;
  }
}

function totalKey(workspaceId: string, month: string, keyId: string, kind: string, id: string): string {
  return recordKey("total", workspaceId, month, keyId, kind, id);
}
