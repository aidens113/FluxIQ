import type { pinnedHttps } from "../../pinned-https.ts";

type Row = { meter?: string; unit?: string; quantity?: number; environmentId?: string | null };
type Environment = { environmentId?: string; observed?: string };

/** What the billing, checkout, invoice, portal and environment routes answer, as far as the journey reads them. */
export type BillingAnswer = {
  ok?: boolean;
  code?: string;
  reason?: string;
  plans?: { id: string }[];
  checkout?: { checkoutId?: string; url?: string };
  portal?: { url?: string };
  invoices?: { invoiceId?: string; subscriptionId?: string | null; status?: string }[];
  environment?: Environment;
  environments?: Environment[];
  account?: {
    state?: string;
    dedicatedEnvironments?: number;
    grants?: { key: string; allocation: string; quantity: number }[];
    seats?: { limit: number; used: number };
    usage?: { rows: Row[] };
    openCheckout?: unknown;
  } | null;
};

/** One signed-in call to a commerce or environment route: its status and its JSON body (a body that is not JSON throws). */
export async function billingCall(https: ReturnType<typeof pinnedHttps>, session: readonly string[], method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: BillingAnswer }> {
  const answer = await https({ method, path, session, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    return { status: answer.status, body: JSON.parse(answer.body) as BillingAnswer };
  } catch {
    throw new Error(`${method} ${path} answered ${answer.status} with no JSON: ${answer.body}`);
  }
}
