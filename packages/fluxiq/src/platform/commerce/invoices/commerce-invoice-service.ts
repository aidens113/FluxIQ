import type { CommerceLedger } from "../model/index.ts";
import { CommerceInvoicesUnavailableError } from "./commerce-invoices-unavailable-error.ts";
import { SQLiteInvoiceReferences } from "./sqlite-invoice-references.ts";
import type { CommerceInvoice, CommerceInvoiceSources } from "./types.ts";

export type CommerceInvoiceServiceOptions = {
  ledger: Pick<CommerceLedger, "listSubscriptions">;
  sources: CommerceInvoiceSources;
  /** Where the settled invoices are kept. */
  rootDir: string;
  now?: () => number;
};

/**
 * An account's invoices. The account's provider customers come from the
 * commerce ledger (read only), never from a caller, so an account sees only
 * invoices of customers FluxIQ bound to it. Open invoices are read from the
 * provider every time; a paid or void invoice is settled, so the first copy
 * is kept and returned from then on, and survives a provider outage.
 */
export class CommerceInvoiceService {
  private readonly ledger: CommerceInvoiceServiceOptions["ledger"];
  private readonly sources: CommerceInvoiceSources;
  private readonly references: SQLiteInvoiceReferences;

  constructor(options: CommerceInvoiceServiceOptions) {
    this.ledger = options.ledger;
    this.sources = options.sources;
    this.references = new SQLiteInvoiceReferences({ rootDir: options.rootDir, ...(options.now === undefined ? {} : { now: options.now }) });
  }

  async close(): Promise<void> {
    await this.references.close();
  }

  /** Newest period first. Throws `CommerceInvoicesUnavailableError` only when a provider did not answer and nothing was kept for its customer. */
  async listInvoices(accountId: string): Promise<CommerceInvoice[]> {
    const customers = new Map<string, { providerId: string; customerId: string }>();
    for (const subscription of await this.ledger.listSubscriptions(accountId)) {
      customers.set(JSON.stringify([subscription.providerId, subscription.customerId]), { providerId: subscription.providerId, customerId: subscription.customerId });
    }
    const invoices = new Map<string, CommerceInvoice>();
    for (const { providerId, customerId } of customers.values()) {
      const kept = await this.references.list(accountId, providerId, customerId);
      const source = Object.hasOwn(this.sources, providerId) ? this.sources[providerId] : undefined;
      let current: CommerceInvoice[] = [];
      if (source !== undefined) {
        try {
          current = (await source.listInvoices(customerId)).filter((invoice) => invoice.customerId === customerId);
        } catch (error) {
          if (!(error instanceof CommerceInvoicesUnavailableError) || kept.length === 0) throw error;
        }
        await this.references.keep(accountId, providerId, current.filter(settled));
      }
      for (const invoice of current) invoices.set(`${providerId}/${invoice.invoiceId}`, invoice);
      // A kept copy stands over what the provider reports now.
      for (const invoice of kept) invoices.set(`${providerId}/${invoice.invoiceId}`, invoice);
    }
    return [...invoices.values()].sort((a, b) => b.periodEndMs - a.periodEndMs || a.invoiceId.localeCompare(b.invoiceId));
  }
}

function settled(invoice: CommerceInvoice): boolean {
  return invoice.status === "paid" || invoice.status === "void";
}
