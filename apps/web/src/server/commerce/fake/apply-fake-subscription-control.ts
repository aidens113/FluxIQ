import type { ProviderSubscriptionState } from "fluxiq/platform";

/**
 * The state the fake provider's subscription takes when its signed
 * `fake.subscription.set` event arrives: what a customer's portal action or
 * the passing of time would do at a real provider, for the local rehearsal's
 * smoke. Only these changes exist, each checked; nothing else in the body is
 * read, and the plan alone still decides what a subscription grants.
 *
 * - `cancelAtPeriodEnd`: the customer cancels (or undoes it) in the portal;
 * - `periodEnded`: the paid period has run out, so the provider's period end
 *   is one millisecond before `nowMs`;
 * - `accountId`: the `fluxiq_account_id` the provider echoes (a string to
 *   stand in for forged metadata, null for none).
 */
export function applyFakeSubscriptionControl(current: ProviderSubscriptionState, set: unknown, nowMs: number): ProviderSubscriptionState {
  if (set === null || typeof set !== "object" || Array.isArray(set)) throw new TypeError("commerce.fake_control_invalid: the change is not an object.");
  const next = structuredClone(current);
  for (const [name, value] of Object.entries(set)) {
    if (name === "cancelAtPeriodEnd" && typeof value === "boolean") next.cancelAtPeriodEnd = value;
    else if (name === "periodEnded" && value === true) next.paidThroughMs = nowMs - 1;
    else if (name === "accountId" && (value === null || (typeof value === "string" && value !== ""))) next.accountId = value;
    else throw new TypeError(`commerce.fake_control_invalid: ${name} is not a change the fake provider makes.`);
  }
  return next;
}
