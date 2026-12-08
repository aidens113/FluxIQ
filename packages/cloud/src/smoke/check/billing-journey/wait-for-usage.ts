import type { DriverContext } from "../../../drivers/index.ts";
import type { pinnedHttps } from "../../pinned-https.ts";
import { billingCall } from "./billing-call.ts";

const BILLING_PATH = "/api/platform/v1/commerce/billing";
const POLL_MS = 5_000;

/**
 * Reads the billing overview until it reports metered running time for the
 * environment (the usage recorder reads the environment's state on its own
 * sampling interval), and answers the quantity in milliseconds. It waits
 * `withinMs`, the recorder's interval and a margin, because the recorder, not
 * the check, decides when a reading lands; failing is the answer after that.
 */
export async function waitForUsage(https: ReturnType<typeof pinnedHttps>, session: readonly string[], context: DriverContext, environmentId: string, withinMs: number): Promise<number> {
  const end = Date.now() + withinMs;
  for (;;) {
    const answer = await billingCall(https, session, "GET", BILLING_PATH);
    const rows = answer.body.account?.usage?.rows ?? [];
    const row = rows.find((entry) => entry.meter === "dedicated-environment" && entry.environmentId === environmentId && (entry.quantity ?? 0) > 0);
    if (row?.quantity !== undefined) return row.quantity;
    if (Date.now() > end) throw new Error(`${Math.round(withinMs / 1000)} seconds after environment ${environmentId} was running, billing reports no metered running time for it: ${JSON.stringify(rows)}`);
    await context.sleep(POLL_MS);
  }
}
