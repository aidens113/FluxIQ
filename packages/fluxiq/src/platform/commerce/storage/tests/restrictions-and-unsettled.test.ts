// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { CommerceConflictError } from "../../model/index.ts";
import type { CommerceRestrictionRequest } from "../../model/index.ts";
import { checkout as recorded } from "../../tests/fixtures.ts";
import { SQLiteCommerceLedger } from "../index.ts";

const roots: string[] = [];
const ledgers: SQLiteCommerceLedger[] = [];
afterEach(async () => {
  await Promise.all(ledgers.splice(0).map((ledger) => ledger.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function ledger(): Promise<{ rootDir: string; open(): SQLiteCommerceLedger }> {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-commerce-restrictions-"));
  roots.push(rootDir);
  return {
    rootDir,
    open() {
      const store = new SQLiteCommerceLedger({ rootDir, now: () => 2_000 });
      ledgers.push(store);
      return store;
    }
  };
}

const request = (changes: Partial<CommerceRestrictionRequest> = {}): CommerceRestrictionRequest => ({
  accountId: "account-a", restrictionId: "r-1", category: "security", reason: "Key reported stolen", restrictedBy: "operator-1", restrictedAtMs: 1_500, ...changes
});

it("records a restriction with who, why and when, idempotently, and refuses a changed one under the same id", async () => {
  const { open } = await ledger();
  const store = open();
  const stored = await store.restrictAccount(request());
  expect(stored).toEqual({ ...request(), lift: null });
  expect(await store.restrictAccount(request())).toEqual(stored);
  await expect(store.restrictAccount(request({ reason: "Something else" }))).rejects.toMatchObject({ code: "restriction-reused" });
  await expect(store.restrictAccount(request({ reason: "  " }))).rejects.toThrow(TypeError);
  // A category outside the type, as a malformed caller would send it.
  await expect(store.restrictAccount(Object.assign(request(), { category: "billing" }))).rejects.toThrow(TypeError);
  await expect(store.restrictAccount(request({ restrictedBy: "" }))).rejects.toThrow(TypeError);
});

it("records the lift once with who, why and when, keeps the history across reopen, and lists only the account's own", async () => {
  const { open } = await ledger();
  const store = open();
  await store.restrictAccount(request());
  await store.restrictAccount(request({ restrictionId: "r-0", restrictedAtMs: 1_000, category: "abuse" }));
  await store.restrictAccount(request({ accountId: "account-b", restrictionId: "r-9" }));
  const lift = { accountId: "account-a", restrictionId: "r-1", liftedBy: "operator-2", reason: "Key rotated", liftedAtMs: 1_800 };
  const lifted = await store.liftRestriction(lift);
  expect(lifted).toEqual({ ...request(), lift: { liftedBy: "operator-2", reason: "Key rotated", liftedAtMs: 1_800 } });
  expect(await store.liftRestriction(lift)).toEqual(lifted);
  await expect(store.liftRestriction({ ...lift, reason: "Changed story" })).rejects.toBeInstanceOf(CommerceConflictError);
  await expect(store.liftRestriction({ ...lift, restrictionId: "r-0", liftedAtMs: 999 })).rejects.toThrow(TypeError);
  expect(await store.liftRestriction({ ...lift, restrictionId: "missing" })).toBeNull();
  expect(await store.liftRestriction({ ...lift, accountId: "account-b" })).toBeNull();
  const reopened = open();
  expect((await reopened.listRestrictions("account-a")).map((entry) => [entry.restrictionId, entry.lift?.liftedBy ?? null])).toEqual([["r-0", null], ["r-1", "operator-2"]]);
  expect((await reopened.listRestrictions("account-b")).map((entry) => entry.restrictionId)).toEqual(["r-9"]);
  expect(await reopened.listRestrictions("account")).toEqual([]);
});

it("lists a provider's unsettled checkouts until each completes or expires, across reopen", async () => {
  const { open } = await ledger();
  const store = open();
  await store.recordCheckout(recorded({ checkoutId: "cs-1" }));
  await store.recordCheckout(recorded({ checkoutId: "cs-2", accountId: "account-b" }));
  await store.recordCheckout(recorded({ checkoutId: "cs-3" }));
  await store.recordCheckout(recorded({ checkoutId: "cs-other", providerId: "other-provider" }));
  expect((await store.listUnsettledCheckouts("fixture-provider")).map((entry) => entry.checkoutId)).toEqual(["cs-1", "cs-2", "cs-3"]);
  await store.completeCheckout({ providerId: "fixture-provider", checkoutId: "cs-1", subscriptionId: "sub-1", completedAtMs: 1_500 });
  await store.expireCheckout("fixture-provider", "cs-2", 1_600);
  const reopened = open();
  expect((await reopened.listUnsettledCheckouts("fixture-provider")).map((entry) => entry.checkoutId)).toEqual(["cs-3"]);
  expect((await reopened.listUnsettledCheckouts("other-provider")).map((entry) => entry.checkoutId)).toEqual(["cs-other"]);
  // A completion after FluxIQ's expiry still binds; it is settled either way.
  await reopened.completeCheckout({ providerId: "fixture-provider", checkoutId: "cs-2", subscriptionId: "sub-2", completedAtMs: 1_700 });
  expect((await reopened.listUnsettledCheckouts("fixture-provider")).map((entry) => entry.checkoutId)).toEqual(["cs-3"]);
});
