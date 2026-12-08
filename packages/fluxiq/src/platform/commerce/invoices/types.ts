export type CommerceInvoiceStatus = "draft" | "open" | "paid" | "uncollectible" | "void";

/** Interface S2: one invoice as a payment provider reports it, in minor currency units (cents). */
export type CommerceInvoice = {
  invoiceId: string;
  customerId: string;
  subscriptionId: string | null;
  status: CommerceInvoiceStatus;
  currency: string;
  amountDueMinor: number;
  amountPaidMinor: number;
  periodStartMs: number;
  periodEndMs: number;
  finalizedAtMs: number | null;
  hostedUrl: string | null;
  pdfUrl: string | null;
};

/** What a payment provider offers beyond `PaymentProvider`: the invoices it issued to one of its customers. */
export interface CommerceInvoiceSource {
  /** Every invoice of the provider customer, newest first; throws `CommerceInvoicesUnavailableError` when the provider did not answer. */
  listInvoices(customerId: string): Promise<CommerceInvoice[]>;
}

/** The invoice sources by the `providerId` of the subscriptions that name them. */
export type CommerceInvoiceSources = Readonly<Record<string, CommerceInvoiceSource>>;
