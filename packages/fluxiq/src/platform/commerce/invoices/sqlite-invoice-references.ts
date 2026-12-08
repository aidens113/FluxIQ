import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { InvoiceRecords, invoiceRecordKey } from "./invoice-records.ts";
import type { CommerceInvoice } from "./types.ts";

type Reference = { accountId: string; providerId: string; invoice: CommerceInvoice };

/**
 * FluxIQ's own copy of each settled invoice, kept the way it was first read
 * and never changed: a settled invoice is a fact the account can show later
 * even if the provider stops answering. It writes a reference once and
 * refuses to replace one.
 */
export class SQLiteInvoiceReferences {
  private readonly repository: SQLiteRepository;
  private readonly now: () => number;
  private readonly ownConnections: SQLiteConnectionPool | undefined;

  constructor(options: { rootDir: string; now?: () => number; connections?: SQLiteConnectionPool }) {
    const connections = options.connections ?? new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
    this.ownConnections = options.connections ? undefined : connections;
    this.repository = new SQLiteRepository({ rootDir: options.rootDir, kind: "platform.commerce.invoices", connections });
    this.now = options.now ?? Date.now;
  }

  async close(): Promise<void> {
    await this.ownConnections?.close();
  }

  /** Keeps each invoice not yet kept; an invoice already kept is left exactly as it was. */
  keep(accountId: string, providerId: string, invoices: readonly CommerceInvoice[]): Promise<void> {
    const nowMs = this.now();
    return this.transaction(async (records) => {
      for (const invoice of invoices) {
        const key = invoiceRecordKey("invoice", providerId, invoice.invoiceId);
        if (await records.get<Reference>(key) !== null) continue;
        const reference: Reference = { accountId, providerId, invoice };
        await records.insert(key, reference, nowMs);
        await records.insert(invoiceRecordKey("account", accountId, providerId, invoice.invoiceId), { providerId, invoiceId: invoice.invoiceId }, nowMs);
      }
    });
  }

  /** The invoices kept for one account's provider customer. */
  list(accountId: string, providerId: string, customerId: string): Promise<CommerceInvoice[]> {
    const prefix = `${invoiceRecordKey("account", accountId, providerId)}/`;
    return this.transaction(async (records) => {
      const invoices: CommerceInvoice[] = [];
      for (const pointer of await records.list<{ providerId: string; invoiceId: string }>(prefix)) {
        const reference = await records.get<Reference>(invoiceRecordKey("invoice", pointer.providerId, pointer.invoiceId));
        if (reference !== null && reference.accountId === accountId && reference.invoice.customerId === customerId) invoices.push(reference.invoice);
      }
      return invoices;
    });
  }

  private transaction<T>(operation: (records: InvoiceRecords) => Promise<T>): Promise<T> {
    return this.repository.transaction({}, (transaction) => operation(new InvoiceRecords(transaction, this.repository.tableName)));
  }
}
