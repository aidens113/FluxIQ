/**
 * The payment provider did not answer a request for invoices (unreachable,
 * rate limited, or its own server error). The message names no id, key or
 * provider body; the cause carries the detail.
 */
export class CommerceInvoicesUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("Payment provider unavailable for listInvoices", options);
    this.name = "CommerceInvoicesUnavailableError";
  }
}
