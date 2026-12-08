import { randomBytes } from "node:crypto";
import { DockerCli, type DriverContext } from "../../../drivers/index.ts";
import type { CloudPlan } from "../../../plan/index.ts";
import { expectStatus } from "../../expect-status.ts";
import type { pinnedHttps } from "../../pinned-https.ts";
import { environmentDocker } from "../environment/index.ts";
import { webhookPoster } from "../webhook-poster.ts";
import { billingCall } from "./billing-call.ts";
import { fakeSubscriptionControl } from "./fake-subscription-control.ts";
import { waitForUsage } from "./wait-for-usage.ts";

const BILLING = "/api/platform/v1/commerce/billing";
const CHECKOUT = "/api/platform/v1/commerce/checkout";
const INVOICES = "/api/platform/v1/commerce/invoices";
const PORTAL = "/api/platform/v1/commerce/portal";
const ENVIRONMENTS = "/api/platform/v1/environments";
/** The usage recorder's sampling interval is up to a minute; allow it, then a margin. */
const USAGE_WAIT_MS = 4 * 60_000;
const PURGE_WAIT_MS = 120_000;

type Https = ReturnType<typeof pinnedHttps>;

/**
 * The billing acceptance of a hosted rehearsal whose provider is `fake`, as
 * a customer would drive it over HTTPS with an account that has bought
 * nothing yet:
 *
 * 1. a Checkout of the plan that sells dedicated browsers and seats, its
 *    signed completion, and the account reads `active` with both grants;
 * 2. two cloud browsers: the first starts, then two concurrent creates race
 *    for the last slot and exactly one is admitted (the other is refused
 *    `entitlement-exhausted`);
 * 3. metered running time and an invoice are readable, and the portal URL
 *    is answered;
 * 4. the customer cancels at period end (the provider's own state changes,
 *    and billing is told by a signed event): `cancel-at-period-end`; the
 *    same completion delivered again and the first control event again (an
 *    older delivery after a newer one) change nothing; a subscription that
 *    claims another `fluxiq_account_id` is refused with 409 and changes
 *    nothing;
 * 5. at period end the account reads `ended`, a new cloud browser is
 *    refused while both that already run still run;
 * 6. the account is deleted and its browsers' containers and volumes go.
 *
 * Not driven over HTTP: two API keys of one workspace sharing one allowance
 * (Core's `shared-allowance` test holds it), and an account export (no route
 * exists to call).
 */
export async function checkBillingJourney(https: Https, plan: CloudPlan, context: DriverContext, session: readonly string[], deleteAccount: () => Promise<string>): Promise<string> {
  const billing = plan.config.billing;
  if (billing === null || billing.provider !== "fake") throw new Error("The billing journey runs on a billing section whose provider is fake.");
  const sold = Object.entries(billing.plans).find(([, entry]) => entry.lines.some((line) => line.unit === "dedicated-browser") && entry.lines.some((line) => line.unit === "seat"));
  if (sold === undefined) throw new Error("No plan sells dedicated browsers with seats.");
  const [planId, entry] = sold;
  const slots = entry.lines.find((line) => line.unit === "dedicated-browser")?.quantity ?? 0;
  const seats = entry.lines.find((line) => line.unit === "seat")?.quantity ?? 0;
  if (slots < 2) throw new Error(`Plan ${planId} sells ${slots} dedicated browser(s); the journey needs two to race for the last slot.`);
  const run = randomBytes(6).toString("hex");
  const call = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => billingCall(https, session, method, path, body);
  const stateOf = async () => (await call("GET", BILLING)).body.account?.state;
  const expectState = async (expected: string, when: string) => {
    const state = await stateOf();
    if (state !== expected) throw new Error(`${when} the account reads ${String(state)}; expected ${expected}.`);
  };

  const before = await call("GET", CHECKOUT);
  if (before.body.account?.state !== "none") throw new Error(`The account starts as ${JSON.stringify(before.body.account ?? null)}; the journey needs one that bought nothing.`);
  const started = await call("POST", CHECKOUT, { planId });
  const checkoutId = started.body.checkout?.checkoutId;
  if (started.status !== 200 || typeof checkoutId !== "string") throw new Error(`Starting a checkout of ${planId} answered ${started.status}: ${JSON.stringify(started.body)}`);
  const subscriptionId = `fake_sub_${checkoutId}`;
  const post = await webhookPoster(https, plan);
  const completion = JSON.stringify({ id: `evt_bill_${run}`, type: "checkout.session.completed", subscriptionId, checkout: { checkoutId, outcome: "completed" } });
  const paid = await post(completion);
  expectStatus(paid, 200, `POST ${post.path} (the fake provider's completion)`);
  if ((JSON.parse(paid.body) as { outcome?: string }).outcome !== "applied") throw new Error(`The completed checkout wrote no subscription: ${paid.body}`);
  const active = (await call("GET", BILLING)).body.account;
  const dedicated = active?.grants?.find((grant) => grant.allocation === "dedicated")?.quantity;
  if (active?.state !== "active" || dedicated !== slots || active.seats?.limit !== seats) throw new Error(`After paying, billing reads ${JSON.stringify(active ?? null)}; expected active with ${slots} dedicated browsers and ${seats} seats.`);

  const environmentIds: string[] = [];
  const first = await call("POST", ENVIRONMENTS, { operationId: `bill-${run}-1` });
  if (first.status !== 200 || first.body.environment?.environmentId === undefined || first.body.environment.observed !== "running") throw new Error(`Starting the first cloud browser answered ${first.status}: ${JSON.stringify(first.body)}`);
  environmentIds.push(first.body.environment.environmentId);
  const race = await Promise.all([2, 3].map((n) => call("POST", ENVIRONMENTS, { operationId: `bill-${run}-${n}` })));
  const admitted = race.filter((answer) => answer.status === 200);
  const refused = race.filter((answer) => answer.status === 402 && answer.body.reason === "entitlement-exhausted");
  if (admitted.length !== 1 || refused.length !== 1) throw new Error(`Two concurrent creates for the last slot answered ${race.map((answer) => answer.status).join(" and ")} (${JSON.stringify(race.map((answer) => answer.body.reason ?? null))}); expected exactly one 200 and one 402 entitlement-exhausted.`);
  const second = admitted[0]?.body.environment?.environmentId;
  if (second === undefined) throw new Error(`The admitted create named no environment: ${JSON.stringify(admitted[0]?.body)}`);
  environmentIds.push(second);

  const metered = await waitForUsage(https, session, context, environmentIds[0]!, USAGE_WAIT_MS);
  const invoices = (await call("GET", INVOICES)).body.invoices ?? [];
  if (!invoices.some((invoice) => invoice.subscriptionId === subscriptionId)) throw new Error(`The account reads these invoices: ${JSON.stringify(invoices)}; expected one for ${subscriptionId}.`);
  const portal = await call("POST", PORTAL);
  if (portal.status !== 200 || !/^https:\/\//u.test(portal.body.portal?.url ?? "")) throw new Error(`The portal answered ${portal.status} ${JSON.stringify(portal.body)}; expected an https URL.`);

  const canceled = await fakeSubscriptionControl(post, subscriptionId, { cancelAtPeriodEnd: true });
  if (canceled.outcome !== "applied") throw new Error(`The cancel at period end was delivered as ${canceled.status} ${String(canceled.outcome)}.`);
  await expectState("cancel-at-period-end", "After the customer cancels at period end");
  const again = await post(completion);
  if ((JSON.parse(again.body) as { outcome?: string }).outcome !== "duplicate") throw new Error(`The first event delivered again after a newer one was not a duplicate: ${again.body}`);
  await expectState("cancel-at-period-end", "After an older event is delivered again");

  const forged = await fakeSubscriptionControl(post, subscriptionId, { accountId: `forged-${run}` });
  if (forged.status !== 409) throw new Error(`A subscription claiming another fluxiq_account_id answered ${forged.status}; expected 409.`);
  await expectState("cancel-at-period-end", "After the forged account claim");
  const cleared = await fakeSubscriptionControl(post, subscriptionId, { accountId: null });
  if (cleared.outcome === undefined) throw new Error("Withdrawing the forged claim was refused.");

  const ended = await fakeSubscriptionControl(post, subscriptionId, { periodEnded: true });
  if (ended.outcome !== "applied") throw new Error(`The end of the period was delivered as ${ended.status} ${String(ended.outcome)}.`);
  await expectState("ended", "At period end");
  const blocked = await call("POST", ENVIRONMENTS, { operationId: `bill-${run}-4` });
  if (blocked.status !== 402) throw new Error(`A new cloud browser after the period ended answered ${blocked.status} ${JSON.stringify(blocked.body)}; expected 402.`);
  const listed = (await call("GET", ENVIRONMENTS)).body.environments ?? [];
  for (const environmentId of environmentIds) {
    if (listed.find((environment) => environment.environmentId === environmentId)?.observed !== "running") throw new Error(`After the period ended, ${environmentId} reads ${JSON.stringify(listed)}; expected it to keep running.`);
  }

  const outcome = await deleteAccount();
  const docker = new DockerCli(context.runner);
  const end = Date.now() + PURGE_WAIT_MS;
  for (const environmentId of environmentIds) {
    for (;;) {
      const left = await environmentDocker.resources(docker, plan, environmentId);
      if (left === "") break;
      if (Date.now() > end) throw new Error(`Two minutes after the account's deletion (${outcome}), environment ${environmentId} still has ${left}.`);
      await context.sleep(2000);
    }
  }
  return `the account paid for ${planId} through the fake provider's signed completion (active, ${slots} browsers, ${seats} seats); two concurrent creates for the last slot admitted exactly one (the other 402 entitlement-exhausted); ${Math.round(metered / 1000)} s of running time were metered and an invoice for ${subscriptionId} and a portal URL were read; cancel at period end read cancel-at-period-end, the first event delivered again was a duplicate and changed nothing, a forged fluxiq_account_id was refused (409) and changed nothing; at period end it read ended, a new browser was refused (402) and both that ran kept running; deleting the account (${outcome}) removed their containers and volumes (two keys of one workspace and an account export are not driven here: see the function's note)`;
}
