import { expect, it } from "vitest";
import { FakePaymentProvider } from "../index.ts";
import type { ProviderSubscriptionState } from "../../types.ts";

const DAY = 24 * 3_600_000;

function subscription(overrides: Partial<ProviderSubscriptionState> = {}): ProviderSubscriptionState {
  return { accountId: null, customerId: "cus_1", subscriptionId: "sub_1", status: "active", paidThroughMs: 60 * DAY, cancelAtPeriodEnd: false, endedAtMs: null, verifiedAtMs: 1, entitlements: [], ...overrides };
}

it("issues one deterministic paid invoice per subscription of the customer, for its paid period", async () => {
  const fake = new FakePaymentProvider({ webhookSecret: "s".repeat(16), now: () => 5 });
  fake.putSubscription(subscription());
  fake.putSubscription(subscription({ subscriptionId: "sub_2", paidThroughMs: 90 * DAY }));
  fake.putSubscription(subscription({ subscriptionId: "sub_other", customerId: "cus_2" }));
  fake.putSubscription(subscription({ subscriptionId: "sub_unpaid", paidThroughMs: null }));
  const invoices = await fake.listInvoices("cus_1");
  expect(invoices.map((invoice) => invoice.subscriptionId)).toEqual(["sub_2", "sub_1"]);
  expect(invoices[1]).toMatchObject({ invoiceId: `fake_in_sub_1_${60 * DAY}`, customerId: "cus_1", status: "paid", periodStartMs: 30 * DAY, periodEndMs: 60 * DAY, amountDueMinor: 0 });
  expect(await fake.listInvoices("cus_1")).toEqual(invoices);
  expect(await fake.listInvoices("cus_unknown")).toEqual([]);
});

it("opens a portal session for a customer", async () => {
  const fake = new FakePaymentProvider({ webhookSecret: "s".repeat(16) });
  expect((await fake.createPortal({ accountId: "account-a", customerId: "cus_1", returnUrl: "https://example.invalid/back" })).url).toMatch(/^https:\/\/portal\.fake\.invalid\/cus_1$/u);
});
