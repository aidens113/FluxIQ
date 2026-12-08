import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillingAction } from "../BillingAction";
import { BillingView } from "../BillingView";
import type { BillingAccount, BillingPageData } from "../types";

const account: BillingAccount = { state: "active", plan: { id: "team", name: "Team" }, grants: [{ key: "cloud.dedicated", allocation: "dedicated", quantity: 2 }], seats: { limit: 5, used: 2 }, usage: { fromMs: Date.UTC(2027, 0, 1), toMs: Date.UTC(2027, 0, 11), rows: [{ meter: "dedicated-environment", unit: "ms", quantity: 7_200_000, workspaceId: "w", environmentId: "e" }] } };
const invoice = { invoiceId: "in_1", customerId: "c", subscriptionId: "s", status: "paid" as const, currency: "usd", amountDueMinor: 1200, amountPaidMinor: 1200, periodStartMs: Date.UTC(2027, 0, 1), periodEndMs: Date.UTC(2027, 1, 1), finalizedAtMs: null, hostedUrl: "https://invoice.example/1", pdfUrl: null };

describe("BillingView", () => {
  it("shows the plan, seats, cloud browsers, usage and invoices", () => {
    const data: BillingPageData = { account, invoices: [invoice] };
    const html = renderToStaticMarkup(<BillingView data={data} failure={null} />);
    expect(html).toContain("Your plan is active.");
    expect(html).toContain("2 of 5 used");
    expect(html).toContain("Cloud browsers held");
    expect(html).toContain("2 h");
    expect(html).toContain("https://invoice.example/1");
    expect(html).toContain("Paid");
  });

  it("says so when there are no invoices, and when the workspace has no billing of its own", () => {
    expect(renderToStaticMarkup(<BillingView data={{ account, invoices: [] }} failure={null} />)).toContain("No invoices yet.");
    expect(renderToStaticMarkup(<BillingView data={{ account: null, invoices: [] }} failure={null} />)).toContain("no billing of its own");
  });

  it("shows a failure to open the portal", () => {
    expect(renderToStaticMarkup(<BillingView data={{ account, invoices: [] }} failure="Try again in a moment." />)).toContain("Try again in a moment.");
  });
});

describe("BillingAction", () => {
  const props = { busy: false, onManagePayment: () => undefined };
  it("is Manage payment with a plan, Choose a plan without one, and nothing while checkout is open", () => {
    expect(renderToStaticMarkup(<BillingAction account={account} {...props} />)).toContain("Manage payment");
    expect(renderToStaticMarkup(<BillingAction account={{ ...account, state: "none" }} {...props} />)).toContain("Choose a plan");
    expect(renderToStaticMarkup(<BillingAction account={{ ...account, state: "ended" }} {...props} />)).toContain('href="/plans"');
    expect(renderToStaticMarkup(<BillingAction account={{ ...account, state: "checkout-pending" }} {...props} />)).toBe("");
    expect(renderToStaticMarkup(<BillingAction account={null} {...props} />)).toBe("");
  });
});
