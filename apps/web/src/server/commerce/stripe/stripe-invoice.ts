import type Stripe from "stripe";
import type { CommerceInvoice, CommerceInvoiceStatus } from "fluxiq/platform";

const STATUSES: readonly string[] = ["draft", "open", "paid", "uncollectible", "void"];

/** One Stripe invoice as FluxIQ's invoice shape: seconds become milliseconds, an invoice without a status is a draft. */
export function stripeInvoice(invoice: Stripe.Invoice, customerId: string): CommerceInvoice {
  if (typeof invoice.id !== "string" || invoice.id === "") throw new Error("Stripe returned an invoice without an id.");
  const status = invoice.status === null || invoice.status === undefined ? "draft" : invoice.status;
  if (!STATUSES.includes(status)) throw new Error(`Stripe invoice ${invoice.id} has the unknown status ${status}.`);
  const parent = invoice.parent?.subscription_details?.subscription;
  const finalizedAt = invoice.status_transitions?.finalized_at;
  return {
    invoiceId: invoice.id,
    customerId,
    subscriptionId: parent === undefined || parent === null ? null : typeof parent === "string" ? parent : parent.id,
    status: status as CommerceInvoiceStatus,
    currency: invoice.currency,
    amountDueMinor: invoice.amount_due,
    amountPaidMinor: invoice.amount_paid,
    periodStartMs: invoice.period_start * 1000,
    periodEndMs: invoice.period_end * 1000,
    finalizedAtMs: typeof finalizedAt === "number" ? finalizedAt * 1000 : null,
    hostedUrl: invoice.hosted_invoice_url ?? null,
    pdfUrl: invoice.invoice_pdf ?? null
  };
}
