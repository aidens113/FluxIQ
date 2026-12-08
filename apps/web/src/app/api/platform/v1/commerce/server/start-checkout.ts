import { CommerceBillingError, PaymentProviderUnavailableError } from "fluxiq/platform";
import { checkoutReturnUrls } from "../../../../../plans/client/plan-choice/return-to";
import { payerOf } from "./payer-of";
import type { CheckoutBody, CommerceRouteAnswer, CommerceRouteDeps } from "./types";

/**
 * Starts a Checkout of one configured plan for the workspace's paying
 * account and answers where to send the person. The plan is named by its
 * configured id only; prices come from the commerce configuration. Checkout
 * returns the person to the same-origin path `returnTo` names (the plan page
 * when it names none or an unsafe one) with `checkout=success` or
 * `checkout=cancel`. `rawBody` is the request's JSON text; text that is not
 * JSON is refused.
 */
export async function startCheckout(deps: CommerceRouteDeps, rawBody: string): Promise<CommerceRouteAnswer<CheckoutBody>> {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch (error) {
    if (error instanceof SyntaxError) return refuse(400, "commerce.invalid_request", "The request is not JSON.");
    throw error;
  }
  const asked = body !== null && typeof body === "object" ? (body as { planId?: unknown; returnTo?: unknown }) : {};
  const planId = asked.planId;
  if (typeof planId !== "string" || !Object.hasOwn(deps.config.plans, planId)) return refuse(400, "commerce.unknown_plan", "Choose one of the plans offered.");
  const accountId = await payerOf(deps);
  if (accountId === null) return refuse(409, "commerce.no_billing_account", "This workspace has no billing account of its own.");
  try {
    const checkout = await deps.billing.createCheckout({ accountId, planId, ...checkoutReturnUrls(deps.publicOrigin, asked.returnTo) });
    return { status: 200, body: { ok: true, checkout: { checkoutId: checkout.checkoutId, url: checkout.url, expiresAtMs: checkout.expiresAtMs } } };
  } catch (error) {
    if (error instanceof CommerceBillingError && error.code === "unknown-plan") return refuse(400, "commerce.unknown_plan", "Choose one of the plans offered.");
    if (error instanceof PaymentProviderUnavailableError) return refuse(503, "commerce.provider_unavailable", "The payment provider did not answer. Try again in a moment.");
    throw error;
  }
}

function refuse(status: 400 | 404 | 409 | 503, code: string, error: string): CommerceRouteAnswer<CheckoutBody> {
  return { status, body: { ok: false, code, error } };
}
