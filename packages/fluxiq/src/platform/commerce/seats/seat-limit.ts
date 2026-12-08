import type { CommerceEntitlement } from "../billing/index.ts";
import { ORGANISATION_CAPABILITY } from "./organisation-capability.ts";

/**
 * How many people an account's organisation workspaces may hold: the sum of
 * `quantity` over its grants in force that carry `iam.organisation` (a
 * plan's seat line, whose provider item quantity is the count). A grant with
 * that capability and no quantity counts no seat. The entitlement carries
 * grants only in a state that admits new work, so a lapsed, ended or
 * restricted account has a limit of 0.
 */
export function seatLimit(entitlement: Pick<CommerceEntitlement, "grants">): number {
  let seats = 0;
  for (const grant of entitlement.grants) {
    if (!grant.capabilities.includes(ORGANISATION_CAPABILITY)) continue;
    if (Number.isSafeInteger(grant.quantity) && (grant.quantity as number) > 0) seats += grant.quantity as number;
  }
  return seats;
}
