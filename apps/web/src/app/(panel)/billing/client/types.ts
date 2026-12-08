import type { BillingInvoice, BillingOverviewBody } from "../../../api/platform/v1/commerce/server";

/** The paying account the billing page shows (the overview body when the workspace has one). */
export type BillingAccount = NonNullable<Extract<BillingOverviewBody, { ok: true }>["account"]>;

/** What the billing page reads: the account (null when the workspace has none of its own) and its invoices, newest period first. */
export type BillingPageData = { account: BillingAccount | null; invoices: BillingInvoice[] };
