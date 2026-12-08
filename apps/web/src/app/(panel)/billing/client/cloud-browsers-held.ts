import type { BillingAccount } from "./types";

/** How many cloud browsers the plan holds for the workspace. */
export function cloudBrowsersHeld(grants: BillingAccount["grants"]): number {
  return grants.filter((grant) => grant.allocation === "dedicated").reduce((total, grant) => total + grant.quantity, 0);
}
