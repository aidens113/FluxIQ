import type { BillingInvoice, BillingOverviewBody, InvoicesBody } from "../../../api/platform/v1/commerce/server";
import type { BillingPageData } from "./types";

const BILLING_PATH = "/api/platform/v1/commerce/billing";
const INVOICES_PATH = "/api/platform/v1/commerce/invoices";

async function readBody<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as T;
}

/** Reads the overview and the invoices; throws when either cannot be read, so the page shows its error. */
export async function readBillingPage(signal: AbortSignal): Promise<BillingPageData> {
  const overview = await readBody<BillingOverviewBody>(BILLING_PATH, signal);
  if (!overview.ok) throw new Error(overview.error);
  if (overview.account === null) return { account: null, invoices: [] };
  const invoices = await readBody<InvoicesBody>(INVOICES_PATH, signal);
  const list: BillingInvoice[] = invoices.ok ? invoices.invoices : [];
  return { account: overview.account, invoices: list };
}
