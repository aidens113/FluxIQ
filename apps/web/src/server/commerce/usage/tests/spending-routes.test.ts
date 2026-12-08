import { describe, expect, it } from "vitest";
import { deleteSpendingLimit } from "../delete-spending-limit";
import { putSpendingLimit } from "../put-spending-limit";
import { spendingAnswer } from "../spending-answer";
import type { SpendingLimitRecord, SpendingPort, UsageRouteDeps } from "../types";

class SpendingLimitError extends Error {
  constructor(readonly code: "not-found" | "duplicate") {
    super(code);
    this.name = "SpendingLimitError";
  }
}

function fake() {
  const limits = new Map<string, SpendingLimitRecord>();
  const log: Array<[string, string]> = [];
  const port: SpendingPort = {
    limits: {
      async createLimit(i) {
        if ([...limits.values()].some((l) => l.keyId === i.keyId && JSON.stringify(l.scope) === JSON.stringify(i.scope))) throw new SpendingLimitError("duplicate");
        if (!(i.monthlyLimitUsd > 0)) throw new TypeError("A monthly limit must be more than 0 US dollars");
        const limit = { limitId: `l${limits.size + 1}`, keyId: i.keyId, scope: i.scope, monthlyLimitUsd: i.monthlyLimitUsd, updatedAtMs: 5, updatedBy: i.actorUserId };
        limits.set(limit.limitId, limit);
        log.push(["created", i.actorUserId]);
        return limit;
      },
      async changeLimit(i) {
        const before = limits.get(i.limitId);
        if (!before) throw new SpendingLimitError("not-found");
        const after = { ...before, monthlyLimitUsd: i.monthlyLimitUsd, updatedBy: i.actorUserId };
        limits.set(i.limitId, after);
        log.push(["changed", i.actorUserId]);
        return after;
      },
      async removeLimit(i) {
        const before = limits.get(i.limitId);
        if (!before) throw new SpendingLimitError("not-found");
        limits.delete(i.limitId);
        log.push(["removed", i.actorUserId]);
        return before;
      },
      async listAudit() { return [{ auditId: "a1", limitId: "l1", action: "created" as const, actorUserId: "admin", atMs: 5, before: null, after: [...limits.values()][0] ?? null }]; }
    },
    authority: {
      async limitStatus() { return [...limits.values()].map((limit) => ({ limit, usedUsd: 0.5 })); },
      async summarizeByTeam() { return [{ teamId: "sales", settledUsd: 0.5, reservedUsd: 0 }]; }
    }
  };
  const deps = { workspaceId: "ws", userId: "admin", spending: port, now: () => Date.UTC(2027, 0, 3) } as unknown as UsageRouteDeps;
  return { deps, log };
}

const team = { kind: "team", teamId: "sales" };

describe("the spending routes' work", () => {
  it("creates, lists, changes and removes a limit as the signed-in person", async () => {
    const { deps, log } = fake();
    const made = await putSpendingLimit(deps, JSON.stringify({ keyId: "key-1", scope: team, monthlyLimitUsd: 10 }));
    expect(made.status).toBe(201);
    const listed = await spendingAnswer(deps, new URL("https://x.test/spending"));
    expect(listed.body).toMatchObject({ ok: true, spending: { month: "2027-01", limits: [{ limitId: "l1", keyId: "key-1", scope: team, monthlyLimitUsd: 10, usedUsd: 0.5 }], byTeam: [{ teamId: "sales" }], audit: [{ action: "created", keyId: "key-1" }] } });
    expect((await putSpendingLimit(deps, JSON.stringify({ limitId: "l1", monthlyLimitUsd: 20 }))).status).toBe(200);
    expect((await deleteSpendingLimit(deps, new URL("https://x.test/spending?limitId=l1"))).status).toBe(200);
    expect(log).toEqual([["created", "admin"], ["changed", "admin"], ["removed", "admin"]]);
  });

  it("answers 409 for a repeat, 404 for a missing limit and 400 for bad input", async () => {
    const { deps } = fake();
    const body = JSON.stringify({ keyId: "key-1", scope: team, monthlyLimitUsd: 10 });
    await putSpendingLimit(deps, body);
    expect((await putSpendingLimit(deps, body)).status).toBe(409);
    expect((await putSpendingLimit(deps, JSON.stringify({ limitId: "nope", monthlyLimitUsd: 1 }))).status).toBe(404);
    expect((await deleteSpendingLimit(deps, new URL("https://x.test/spending?limitId=nope"))).status).toBe(404);
    expect((await deleteSpendingLimit(deps, new URL("https://x.test/spending"))).status).toBe(400);
    expect((await putSpendingLimit(deps, "not json")).status).toBe(400);
    expect((await putSpendingLimit(deps, JSON.stringify({ keyId: "k", scope: { kind: "robot" }, monthlyLimitUsd: 1 }))).status).toBe(400);
    expect((await putSpendingLimit(deps, JSON.stringify({ keyId: "k", scope: team, monthlyLimitUsd: -1 }))).status).toBe(400);
    expect((await spendingAnswer(deps, new URL("https://x.test/spending?month=2027-99"))).status).toBe(400);
  });
});
