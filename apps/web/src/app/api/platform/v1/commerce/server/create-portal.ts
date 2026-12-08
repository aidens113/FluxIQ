import { CommerceBillingError, PaymentProviderUnavailableError } from "fluxiq/platform";
import { payerOf } from "./payer-of";
import type { CommerceRouteAnswer, CommerceRouteDeps, PortalBody } from "./types";

/** The page the provider's billing portal returns the person to. */
export const BILLING_PAGE = "/billing";

/**
 * Opens the provider's billing portal for the workspace's paying account and
 * answers its URL; the person returns to the billing page. An account that has
 * never paid has no customer at the provider, so there is no portal yet.
 */
export async function createPortal(deps: CommerceRouteDeps): Promise<CommerceRouteAnswer<PortalBody>> {
  const accountId = await payerOf(deps);
  if (accountId === null) return refuse(409, "commerce.no_billing_account", "This workspace has no billing account of its own.");
  try {
    const portal = await deps.billing.createPortal({ accountId, returnUrl: new URL(BILLING_PAGE, deps.publicOrigin).toString() });
    return { status: 200, body: { ok: true, portal: { url: portal.url } } };
  } catch (error) {
    if (error instanceof CommerceBillingError && error.code === "no-customer") return refuse(409, "commerce.no_customer", "There is no billing to manage yet. Choose a plan first.");
    if (error instanceof PaymentProviderUnavailableError) return refuse(503, "commerce.provider_unavailable", "The payment provider did not answer. Try again in a moment.");
    throw error;
  }
}

function refuse(status: 409 | 503, code: string, error: string): CommerceRouteAnswer<PortalBody> {
  return { status, body: { ok: false, code, error } };
}
