import { payerOf } from "./payer-of";
import type { CommerceRouteAnswer, CommerceRouteDeps, InvoicesBody } from "./types";

/** The paying account's invoices, newest period first; none for a workspace without a paying account. */
export async function listInvoices(deps: CommerceRouteDeps): Promise<CommerceRouteAnswer<InvoicesBody>> {
  const accountId = await payerOf(deps);
  if (accountId === null) return { status: 200, body: { ok: true, invoices: [] } };
  const invoices = await deps.ports.listInvoices(accountId);
  return { status: 200, body: { ok: true, invoices: [...invoices].sort((a, b) => b.periodStartMs - a.periodStartMs) } };
}
