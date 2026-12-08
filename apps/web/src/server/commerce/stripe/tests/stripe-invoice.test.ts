import type Stripe from "stripe";
import { expect, it } from "vitest";
import { stripeInvoice } from "..";

function invoice(overrides: Record<string, unknown> = {}): Stripe.Invoice {
  return {
    id: "in_1", status: "paid", currency: "usd", amount_due: 2500, amount_paid: 2500, period_start: 100, period_end: 200,
    status_transitions: { finalized_at: 110 }, hosted_invoice_url: "https://invoice.example.invalid/in_1", invoice_pdf: "https://invoice.example.invalid/in_1.pdf",
    parent: { type: "subscription_details", quote_details: null, subscription_details: { metadata: null, subscription: "sub_1" } },
    ...overrides
  } as unknown as Stripe.Invoice;
}

it("maps a Stripe invoice to seconds-free milliseconds and minor units", () => {
  expect(stripeInvoice(invoice(), "cus_1")).toEqual({
    invoiceId: "in_1", customerId: "cus_1", subscriptionId: "sub_1", status: "paid", currency: "usd", amountDueMinor: 2500, amountPaidMinor: 2500,
    periodStartMs: 100_000, periodEndMs: 200_000, finalizedAtMs: 110_000, hostedUrl: "https://invoice.example.invalid/in_1", pdfUrl: "https://invoice.example.invalid/in_1.pdf"
  });
});

it("treats a draft without links, a subscription or a finalization as such, and refuses an unknown status", () => {
  expect(stripeInvoice(invoice({ status: null, status_transitions: { finalized_at: null }, hosted_invoice_url: null, invoice_pdf: undefined, parent: null }), "cus_1")).toMatchObject({ status: "draft", subscriptionId: null, finalizedAtMs: null, hostedUrl: null, pdfUrl: null });
  expect(() => stripeInvoice(invoice({ status: "weird" }), "cus_1")).toThrow(/unknown status/u);
});
