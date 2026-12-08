import { randomBytes } from "node:crypto";
import { expectStatus } from "../../expect-status.ts";
import type { WebhookPost } from "../webhook-poster.ts";

/** What a customer's portal action or the passing of time does to a subscription at the provider: the fake provider's signed control event. */
export type FakeSubscriptionChange = { cancelAtPeriodEnd?: boolean; periodEnded?: true; accountId?: string | null };

/**
 * Delivers the fake provider's signed `fake.subscription.set` event: the
 * provider changes its own subscription (as the portal's cancel button or the
 * end of a paid period would) and the signed event tells billing to fetch it.
 * Only the holder of the deployment's webhook secret can sign it. Answers the
 * status and the billing outcome of the delivery.
 */
export async function fakeSubscriptionControl(post: WebhookPost, subscriptionId: string, set: FakeSubscriptionChange): Promise<{ status: number; outcome: string | undefined }> {
  const answer = await post(JSON.stringify({ id: `evt_control_${randomBytes(6).toString("hex")}`, type: "fake.subscription.set", subscriptionId, set }));
  if (answer.status !== 200) return { status: answer.status, outcome: undefined };
  expectStatus(answer, 200, `POST ${post.path} (fake.subscription.set ${JSON.stringify(set)})`);
  return { status: 200, outcome: (JSON.parse(answer.body) as { outcome?: string }).outcome };
}
