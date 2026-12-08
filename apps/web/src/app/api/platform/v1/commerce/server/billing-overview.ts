import { matchPlan } from "./match-plan";
import { payerOf } from "./payer-of";
import type { BillingOverviewBody, CommerceRouteAnswer, CommerceRouteDeps } from "./types";

/** The start of the UTC month `nowMs` falls in. */
function monthStartMs(nowMs: number): number {
  const now = new Date(nowMs);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

/**
 * The billing page's view of the paying account: its state, its plan, the
 * grants in force, the grace and retention dates, its seats and what its
 * cloud browsers and storage used this month. A workspace with no paying
 * account answers `account: null`.
 */
export async function billingOverview(deps: CommerceRouteDeps): Promise<CommerceRouteAnswer<BillingOverviewBody>> {
  const accountId = await payerOf(deps);
  if (accountId === null) return { status: 200, body: { ok: true, account: null } };
  const toMs = deps.now();
  const fromMs = monthStartMs(toMs);
  const [entitlement, seats, rows] = await Promise.all([
    deps.billing.getEntitlement(accountId),
    deps.ports.getSeatAllowance(accountId),
    deps.ports.summarizeUsage({ accountId, fromMs, toMs })
  ]);
  return {
    status: 200,
    body: {
      ok: true,
      account: {
        state: entitlement.state,
        plan: matchPlan(deps.config.plans, entitlement.grants),
        grants: entitlement.grants.map((grant) => ({ key: grant.key, allocation: grant.allocation, quantity: grant.quantity ?? grant.resourceIds.length })),
        ...(entitlement.graceEndsAt === undefined ? {} : { graceEndsAt: entitlement.graceEndsAt }),
        ...(entitlement.retentionEndsAt === undefined ? {} : { retentionEndsAt: entitlement.retentionEndsAt }),
        seats,
        usage: { fromMs, toMs, rows }
      }
    }
  };
}
