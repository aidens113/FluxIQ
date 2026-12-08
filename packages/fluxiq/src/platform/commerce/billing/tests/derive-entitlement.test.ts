import { expect, it } from "vitest";
import type { CommerceBillingPolicy, CommerceCheckoutRecord, CommerceRestriction, CommerceSubscriptionRecord, CommerceSubscriptionSnapshot } from "../../model/index.ts";
import { checkout as recorded, event, grant } from "../../tests/fixtures.ts";
import { deriveCommerceEntitlement } from "../index.ts";

const policy: CommerceBillingPolicy = { allowTrial: false, graceMs: 1_000, retentionMs: 10_000 };
const record = (id: string, changes: Partial<CommerceSubscriptionSnapshot> = {}): CommerceSubscriptionRecord =>
  ({ ...event(id, 1, { subscriptionId: id, ...changes }).subscription, providerId: "fixture-provider" });
const derive = (subscriptions: CommerceSubscriptionRecord[], checkouts: CommerceCheckoutRecord[] = [], nowMs = 2_000, restrictions: CommerceRestriction[] = []) =>
  deriveCommerceEntitlement({ accountId: "account-a", subscriptions, checkouts, restrictions, nowMs, policy });
const restriction = (changes: Partial<CommerceRestriction> = {}): CommerceRestriction => ({
  accountId: "account-a", restrictionId: "r-1", category: "security", reason: "Key reported stolen", restrictedBy: "operator-1", restrictedAtMs: 1_500, lift: null, ...changes
});

it("reports the most permissive state across an account's subscriptions and only admitting grants", () => {
  const dedicated = grant({ key: "cloud.dedicated", allocation: "dedicated", resourceIds: ["box-1"] });
  const entitlement = derive([record("ended", { status: "canceled", endedAtMs: 1_000 }), record("paid", { entitlements: [dedicated] }), record("late", { status: "past-due", paidThroughMs: 1_500 })]);
  expect(entitlement).toMatchObject({ state: "active", grants: [dedicated, grant()] });
  expect(entitlement.graceEndsAt).toBeUndefined();
});

it("reports past-due with the latest grace end when nothing is fully paid", () => {
  expect(derive([record("one", { status: "past-due", paidThroughMs: 1_500 }), record("two", { status: "past-due", paidThroughMs: 1_800 })]))
    .toMatchObject({ state: "past-due", graceEndsAt: 2_800 });
});

it("ranks a scheduled cancel above suspension, a new checkout above an ended subscription", () => {
  expect(derive([record("s", { status: "unpaid" }), record("c", { cancelAtPeriodEnd: true })])).toMatchObject({ state: "cancel-at-period-end", grants: [grant()] });
  const checkout = recorded();
  expect(derive([record("e", { status: "canceled", endedAtMs: 1_000 })], [checkout])).toMatchObject({ state: "checkout-pending", grants: [] });
  expect(derive([record("e", { status: "canceled", endedAtMs: 1_000 })], [checkout], 3_000)).toMatchObject({ state: "ended", retentionEndsAt: 11_000 });
});

it("counts a checkout pending only while it is open: not completed, not expired by FluxIQ, before its expiry", () => {
  const ended = record("e", { status: "canceled", endedAtMs: 1_000 });
  expect(derive([ended], [recorded()])).toMatchObject({ state: "checkout-pending" });
  expect(derive([ended], [recorded({ subscriptionId: "sub-1", completedAtMs: 1_500 })])).toMatchObject({ state: "ended" });
  expect(derive([ended], [recorded({ expiredAtMs: 1_500 })])).toMatchObject({ state: "ended" });
  expect(derive([], [recorded({ expiredAtMs: 1_500 })]).revision).not.toBe(derive([], [recorded()]).revision);
});

it("copies a counted grant's quantity into the entitlement", () => {
  const browsers = grant({ key: "cloud.dedicated", allocation: "dedicated", quantity: 2 });
  expect(derive([record("paid", { entitlements: [browsers] })]).grants).toEqual([browsers]);
});

it("ignores another account's subscriptions and checkouts", () => {
  const foreign = record("foreign", { accountId: "account-b" });
  const checkout = recorded({ accountId: "account-b", checkoutId: "cs-9" });
  expect(derive([foreign], [checkout])).toMatchObject({ accountId: "account-a", state: "none", grants: [] });
});

it("derives a stable revision that changes with the entitlement or its ledger facts, not with re-verification", () => {
  const base = derive([record("paid")]);
  expect(derive([record("paid")]).revision).toBe(base.revision);
  expect(derive([{ ...record("paid"), version: 7, verifiedAtMs: 1_900 }]).revision).toBe(base.revision);
  expect(derive([record("paid", { paidThroughMs: 6_000 })]).revision).not.toBe(base.revision);
  expect(derive([record("paid")], [], 5_000).revision).not.toBe(base.revision);
  expect(base.revision).toMatch(/^[a-f0-9]{32}$/u);
});

it("reports an operator restriction in force as restricted with no grants, above every paid state, until it is lifted", () => {
  const paid = record("paid");
  const restricted = derive([paid], [], 2_000, [restriction()]);
  expect(restricted).toMatchObject({ state: "restricted", grants: [], restriction: { category: "security", restrictedAtMs: 1_500 } });
  expect(restricted.revision).not.toBe(derive([paid]).revision);
  const lift = { liftedBy: "operator-2", reason: "Key rotated", liftedAtMs: 2_500 };
  expect(derive([paid], [], 2_000, [restriction({ lift })])).toMatchObject({ state: "restricted" });
  const lifted = derive([paid], [], 2_500, [restriction({ lift })]);
  expect(lifted).toMatchObject({ state: "active", grants: [grant()] });
  expect(lifted.restriction).toBeUndefined();
  // Not yet in force, and another account's restriction, change nothing.
  expect(derive([paid], [], 2_000, [restriction({ restrictedAtMs: 2_001 })])).toMatchObject({ state: "active" });
  expect(derive([paid], [], 2_000, [restriction({ accountId: "account-b" })])).toMatchObject({ state: "active" });
  // An account with no plan at all is restricted too.
  expect(derive([], [], 2_000, [restriction({ category: "abuse" })])).toMatchObject({ state: "restricted", restriction: { category: "abuse" } });
});
