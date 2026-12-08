import type { CommerceBillingService, PlatformStore } from "fluxiq/platform";
import type { CommerceConfig } from "../../../../../../server/commerce";

/** One invoice, as interface S2 names it (`packages/fluxiq/src/platform/commerce/invoices/`). */
export type BillingInvoice = {
  invoiceId: string;
  customerId: string;
  subscriptionId: string | null;
  status: "draft" | "open" | "paid" | "uncollectible" | "void";
  currency: string;
  amountDueMinor: number;
  amountPaidMinor: number;
  periodStartMs: number;
  periodEndMs: number;
  finalizedAtMs: number | null;
  hostedUrl: string | null;
  pdfUrl: string | null;
};

/** What one metered use came to over a period, as interface S3's `summarize` answers. */
export type BillingUsageRow = { meter: string; unit: string; quantity: number; workspaceId: string; environmentId: string | null };

/** The seats an account's plan allows and its people use (interface S1). */
export type BillingSeats = { limit: number; used: number };

/** What the billing routes reach beside the billing service: seats, invoices and the usage ledger, each as its interface names it. */
export type CommerceRoutePorts = {
  getSeatAllowance(accountId: string): Promise<BillingSeats>;
  listInvoices(accountId: string): Promise<BillingInvoice[]>;
  summarizeUsage(query: { accountId: string; fromMs: number; toMs: number }): Promise<BillingUsageRow[]>;
};

/** What the billing routes reach, resolved for one request after its IAM decision. */
export type CommerceRouteDeps = {
  /** The caller's workspace, from its held session, never the request. */
  workspaceId: string;
  billing: Pick<CommerceBillingService, "createCheckout" | "createPortal" | "getEntitlement" | "listCheckouts">;
  config: Pick<CommerceConfig, "plans">;
  workspaces: Pick<PlatformStore, "getWorkspace">;
  ports: CommerceRoutePorts;
  /** The panel's public origin, which Checkout and the billing portal return the person to. */
  publicOrigin: string;
  now(): number;
};

/** A route answer: the status and the JSON body. */
export type CommerceRouteAnswer<Body = unknown> = { status: 200 | 400 | 404 | 409 | 503; body: Body };

/** A refusal every commerce route answers the same way. */
export type CommerceRefusal = { ok: false; code: string; error: string };

/** The billing page's answer. `account` is null for a workspace with no paying account of its own. */
export type BillingOverviewBody =
  | { ok: true; account: null }
  | {
      ok: true;
      account: {
        state: string;
        /** The configured plan whose grants the account holds, or null when none matches (no plan, or a plan since renamed). */
        plan: { id: string; name: string } | null;
        grants: { key: string; allocation: string; quantity: number }[];
        graceEndsAt?: number;
        retentionEndsAt?: number;
        seats: BillingSeats;
        /** What the account used since the start of this month (UTC). */
        usage: { fromMs: number; toMs: number; rows: BillingUsageRow[] };
      };
    }
  | CommerceRefusal;

/** The invoices list's answer; a workspace with no paying account has none. */
export type InvoicesBody = { ok: true; invoices: BillingInvoice[] } | CommerceRefusal;

/** The billing portal's answer: where to send the person. */
export type PortalBody = { ok: true; portal: { url: string } } | CommerceRefusal;

/** Starting a Checkout's answer: where to send the person. */
export type CheckoutBody = { ok: true; checkout: { checkoutId: string; url: string; expiresAtMs: number } } | CommerceRefusal;
