// @fluxiq-test-group real-sql
import { afterEach, expect, it } from "vitest";
import { grant } from "../../tests/fixtures.ts";
import { removeBillingRoots, setup, state } from "./billing-harness.ts";

afterEach(removeBillingRoots);

const URLS = { successUrl: "https://example.invalid/ok", cancelUrl: "https://example.invalid/no" };
const EMPTY = { reconciled: [], failed: [], checkoutsExpired: [], checkoutsBound: [], checkoutsAwaitingCompletion: [], checkoutsFailed: [] };

it("restricts a paying account at once on an operator's word, audits who, why and when, and restores it on the lift", async () => {
  const billing = await setup();
  billing.fake.putSubscription(state());
  await billing.deliver("evt-paid");
  const active = await billing.service.getEntitlement("account-a");
  expect(active).toMatchObject({ state: "active", grants: [grant()] });

  const restriction = await billing.service.restrictAccount({ accountId: "account-a", restrictionId: "op-req-1", category: "security", reason: "Key reported stolen", operatorId: "operator-1" });
  expect(restriction).toEqual({ accountId: "account-a", restrictionId: "op-req-1", category: "security", reason: "Key reported stolen", restrictedBy: "operator-1", restrictedAtMs: 2_000, lift: null });
  const restricted = await billing.service.getEntitlement("account-a");
  expect(restricted).toMatchObject({ state: "restricted", grants: [], restriction: { category: "security", restrictedAtMs: 2_000 } });
  expect(restricted.revision).not.toBe(active.revision);
  // A retried request records it once.
  await billing.service.restrictAccount({ accountId: "account-a", restrictionId: "op-req-1", category: "security", reason: "Key reported stolen", operatorId: "operator-1" });
  expect(await billing.service.listRestrictions("account-a")).toHaveLength(1);

  // Billing events keep flowing while restricted; none of them lifts it.
  billing.fake.putSubscription(state({ paidThroughMs: 9_000, entitlements: [grant({ validUntilMs: 9_000 })] }));
  expect(await billing.deliver("evt-renewed")).toMatchObject({ outcome: "applied", version: 2 });
  expect(await billing.restart().getEntitlement("account-a")).toMatchObject({ state: "restricted", grants: [] });
  expect(await billing.service.getEntitlement("account-b")).toMatchObject({ state: "none" });

  billing.clock.nowMs = 2_400;
  const lifted = await billing.service.liftRestriction({ accountId: "account-a", restrictionId: "op-req-1", reason: "Key rotated, appeal upheld", operatorId: "operator-2" });
  expect(lifted?.lift).toEqual({ liftedBy: "operator-2", reason: "Key rotated, appeal upheld", liftedAtMs: 2_400 });
  expect(await billing.service.getEntitlement("account-a")).toMatchObject({ state: "active", grants: [grant({ validUntilMs: 9_000 })] });
  expect(await billing.service.liftRestriction({ accountId: "account-a", restrictionId: "unknown", reason: "x", operatorId: "operator-2" })).toBeNull();
  await expect(billing.service.restrictAccount({ accountId: "account-a", restrictionId: "op-req-2", category: "abuse", reason: " ", operatorId: "operator-1" })).rejects.toMatchObject({ code: "invalid-request" });
});

it("settles a checkout left open past its expiry on the periodic pass: an expiry is recorded, a completion waits for its event", async () => {
  const billing = await setup({ bound: false });
  const abandoned = await billing.service.createCheckout({ accountId: "account-a", planId: "browser", ...URLS });
  billing.clock.nowMs = 2_999;
  expect(await billing.service.reconcileDue()).toEqual(EMPTY);

  billing.clock.nowMs = 3_000;
  expect(await billing.service.reconcileDue()).toEqual({ ...EMPTY, checkoutsExpired: [abandoned.checkoutId] });
  expect((await billing.ledger.getCheckout("fake", abandoned.checkoutId))?.expiredAtMs).toBe(3_000);
  expect(await billing.service.reconcileDue()).toEqual(EMPTY);

  // Paid before its expiry, but the completion event has not arrived: the pass reports it and records no expiry.
  const paid = await billing.service.createCheckout({ accountId: "account-a", planId: "browser", ...URLS });
  billing.fake.completeCheckout(paid.checkoutId);
  billing.clock.nowMs = 4_000;
  expect(await billing.service.reconcileDue()).toEqual({ ...EMPTY, checkoutsAwaitingCompletion: [paid.checkoutId] });
  expect((await billing.ledger.getCheckout("fake", paid.checkoutId))?.expiredAtMs).toBeNull();
  billing.fake.putSubscription(state({ accountId: null, subscriptionId: "sub-new", verifiedAtMs: 4_000 }));
  expect(await billing.complete("evt-done", paid.checkoutId, "sub-new")).toMatchObject({ outcome: "applied" });
  expect(await billing.service.reconcileDue()).toEqual(EMPTY);
});

it("binds a checkout the provider completed to the subscription it names, so a missed completion event is not needed", async () => {
  const billing = await setup({ bound: false });
  const paid = await billing.service.createCheckout({ accountId: "account-a", planId: "browser", ...URLS });
  billing.fake.completeCheckout(paid.checkoutId, "sub-new");
  billing.clock.nowMs = 4_000;

  // The subscription is not readable yet: nothing is bound, and the checkout stays unsettled for the next pass.
  expect(await billing.service.reconcileDue()).toEqual({ ...EMPTY, checkoutsFailed: [{ checkoutId: paid.checkoutId, error: expect.any(String) }] });
  expect((await billing.ledger.getCheckout("fake", paid.checkoutId))?.completedAtMs).toBeNull();

  billing.fake.putSubscription(state({ accountId: null, subscriptionId: "sub-new", verifiedAtMs: 4_000 }));
  expect(await billing.service.reconcileDue()).toEqual({ ...EMPTY, checkoutsBound: [paid.checkoutId] });
  expect(await billing.ledger.getCheckout("fake", paid.checkoutId)).toMatchObject({ completedAtMs: 4_000, subscriptionId: "sub-new" });
  expect(await billing.service.getEntitlement("account-a")).toMatchObject({ state: "active" });
  expect(await billing.service.reconcileDue()).toEqual(EMPTY);
});

it("reports a provider outage on the periodic checkout pass and settles the checkout on the next one", async () => {
  const billing = await setup({ bound: false });
  const checkout = await billing.service.createCheckout({ accountId: "account-a", planId: "browser", ...URLS });
  billing.clock.nowMs = 3_000;
  billing.fake.unavailable = true;
  const report = await billing.service.reconcileDue();
  expect(report.checkoutsFailed).toEqual([{ checkoutId: checkout.checkoutId, error: expect.any(String) }]);
  expect((await billing.ledger.getCheckout("fake", checkout.checkoutId))?.expiredAtMs).toBeNull();
  billing.fake.unavailable = false;
  expect(await billing.service.reconcileDue()).toEqual({ ...EMPTY, checkoutsExpired: [checkout.checkoutId] });
});

it("reconciles out-of-order deliveries against provider state across a restart, and replays the earlier ones as duplicates", async () => {
  const billing = await setup();
  billing.fake.putSubscription(state({ status: "canceled", paidThroughMs: null, endedAtMs: 1_900, entitlements: [] }));
  const late = billing.fake.signedEvent({ id: "evt-2-canceled", type: "customer.subscription.deleted", subscriptionId: "sub-a" });
  expect(await billing.service.ingestWebhook(late.rawBody, late.signature)).toMatchObject({ outcome: "applied", version: 1 });
  const restarted = billing.restart();
  // The older activation arrives after the restart: it triggers a fetch of current state, never restores its own.
  const early = billing.fake.signedEvent({ id: "evt-1-activated", type: "customer.subscription.created", subscriptionId: "sub-a" });
  expect(await restarted.ingestWebhook(early.rawBody, early.signature)).toMatchObject({ outcome: "applied", version: 2 });
  expect(await restarted.getEntitlement("account-a")).toMatchObject({ state: "ended", grants: [] });
  expect(await restarted.ingestWebhook(late.rawBody, late.signature)).toMatchObject({ outcome: "duplicate", version: 1 });
  expect(await restarted.ingestWebhook(early.rawBody, early.signature)).toMatchObject({ outcome: "duplicate", version: 2 });
  expect(billing.fake.fetches.get("sub-a")).toBe(2);
});
