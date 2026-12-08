import type { BillingInvoice } from "../../../api/platform/v1/commerce/server";

const WORDS: Readonly<Record<BillingInvoice["status"], string>> = {
  paid: "Paid",
  open: "Due",
  draft: "Not final yet",
  void: "Cancelled",
  uncollectible: "Not collected"
};

/** An invoice's status in words a person uses. */
export function describeInvoiceStatus(status: BillingInvoice["status"]): string {
  return WORDS[status];
}
