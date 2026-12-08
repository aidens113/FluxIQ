import { composedCommerce } from "../../../../../../server/commerce";
import { getSeatAllowance } from "../../../../../../server/commerce/seats";
import type { CommerceRoutePorts } from "./types";

/**
 * The seats, invoices and usage the billing routes reach: seats from
 * interface S1, invoices and the usage ledger from the commerce composition
 * (interfaces S2 and S3), which the same composition that builds the billing
 * service owns.
 */
export async function resolveRoutePorts(): Promise<CommerceRoutePorts> {
  const composition = await composedCommerce();
  if (composition === null) throw new Error("commerce.unavailable: this server bills nothing.");
  return {
    getSeatAllowance,
    listInvoices: (accountId) => composition.invoices.listInvoices(accountId),
    summarizeUsage: (query) => composition.usage.summarize(query)
  };
}
