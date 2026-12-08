import { createHash } from "node:crypto";
import type { CommerceInvoice, CommerceInvoiceSource } from "../../invoices/index.ts";
import { PaymentProviderUnavailableError } from "../payment-provider-unavailable-error.ts";
import { PaymentWebhookVerificationError } from "../payment-webhook-verification-error.ts";
import { signWebhookPayload, verifyWebhookSignature } from "../signature/index.ts";
import type {
  PaymentCheckout,
  PaymentCheckoutExpiry,
  PaymentCheckoutRequest,
  PaymentPortalRequest,
  PaymentProvider,
  ProviderSubscriptionFetch,
  ProviderSubscriptionState,
  ProviderWebhookEvent
} from "../types.ts";

/** The period one fake invoice covers: a month. */
const FAKE_INVOICE_PERIOD_MS = 30 * 24 * 3_600_000;

type FakeEventBody = { id: string; type: string; subscriptionId: string | null; checkout?: ProviderWebhookEvent["checkout"] };

/**
 * An in-memory payment provider for tests and local development. It keeps
 * subscriptions the test sets, signs its webhooks with the same v1 scheme the
 * Stripe adapter verifies, and never reaches a network. Its URLs use the
 * reserved `.invalid` domain so nothing can follow them.
 */
export class FakePaymentProvider implements PaymentProvider, CommerceInvoiceSource {
  readonly providerId: string;
  /** How often each subscription was fetched, so tests can prove a duplicate made no provider call. */
  readonly fetches = new Map<string, number>();
  /** Each cancellation the fake carried out, by idempotency key: a retry with the same key is not another one. */
  readonly cancellations = new Map<string, string>();
  /** Each customer closure, by idempotency key. */
  readonly customerClosures = new Map<string, string>();
  /** Each checkout the fake created, by id: the plan it sells and whether it is open, completed or expired. */
  readonly checkouts = new Map<string, { planId: string; accountId: string; customerId: string | null; status: "open" | "completed" | "expired"; subscriptionId: string | null }>();
  /** While true, cancelling, closing and expiring throw `PaymentProviderUnavailableError`, as an outage would. */
  unavailable = false;
  private readonly subscriptions = new Map<string, ProviderSubscriptionState>();
  private readonly webhookSecret: string;
  private readonly now: () => number;
  private readonly checkoutLifetimeMs: number;
  private checkoutCount = 0;

  constructor(options: { webhookSecret: string; providerId?: string; now?: () => number; checkoutLifetimeMs?: number }) {
    if (typeof options.webhookSecret !== "string" || options.webhookSecret.length < 16) throw new TypeError("The fake provider needs a webhook secret of at least 16 characters");
    this.webhookSecret = options.webhookSecret;
    this.providerId = options.providerId ?? "fake";
    this.now = options.now ?? Date.now;
    this.checkoutLifetimeMs = options.checkoutLifetimeMs ?? 24 * 60 * 60 * 1000;
  }

  /** Sets (or replaces) the provider's current state of one subscription. */
  putSubscription(subscription: ProviderSubscriptionState): void {
    this.subscriptions.set(subscription.subscriptionId, structuredClone(subscription));
  }

  /** A webhook delivery as the provider would send it: the raw body and its signature header. */
  signedEvent(event: FakeEventBody, timestampMs = this.now()): { rawBody: string; signature: string } {
    const rawBody = JSON.stringify(event);
    return { rawBody, signature: signWebhookPayload(rawBody, this.webhookSecret, timestampMs) };
  }

  async createCheckout(request: PaymentCheckoutRequest): Promise<PaymentCheckout> {
    this.checkoutCount += 1;
    const checkoutId = `fake_cs_${this.checkoutCount}`;
    this.checkouts.set(checkoutId, { planId: request.planId, accountId: request.accountId, customerId: request.customerId ?? null, status: "open", subscriptionId: null });
    return { checkoutId, url: `https://checkout.fake.invalid/${checkoutId}?plan=${encodeURIComponent(request.planId)}`, expiresAtMs: this.now() + this.checkoutLifetimeMs };
  }

  /**
   * Marks a checkout completed, as a person paying would; its subscription is
   * set separately with `putSubscription`. Name it as `subscriptionId` for a
   * provider that answers which subscription the checkout created.
   */
  completeCheckout(checkoutId: string, subscriptionId?: string): void {
    const checkout = this.checkouts.get(checkoutId);
    if (checkout === undefined) throw new Error(`The fake provider has no checkout ${checkoutId}`);
    checkout.status = "completed";
    checkout.subscriptionId = subscriptionId ?? null;
  }

  async expireCheckout(checkoutId: string): Promise<PaymentCheckoutExpiry> {
    if (this.unavailable) throw new PaymentProviderUnavailableError("expireCheckout");
    const checkout = this.checkouts.get(checkoutId);
    if (checkout?.status === "completed") return { outcome: "completed", subscriptionId: checkout.subscriptionId };
    if (checkout !== undefined) checkout.status = "expired";
    return { outcome: "expired" };
  }

  async createPortal(request: PaymentPortalRequest): Promise<{ url: string }> {
    return { url: `https://portal.fake.invalid/${encodeURIComponent(request.customerId)}` };
  }

  async verifyWebhook(rawBody: string, signatureHeader: string | null): Promise<ProviderWebhookEvent> {
    verifyWebhookSignature({ payload: rawBody, header: signatureHeader, secret: this.webhookSecret, nowMs: this.now(), toleranceMs: 300_000 });
    let body: Partial<FakeEventBody>;
    try { body = JSON.parse(rawBody) as Partial<FakeEventBody>; }
    catch { throw new PaymentWebhookVerificationError("malformed-payload"); }
    if (typeof body.id !== "string" || body.id === "" || typeof body.type !== "string" || (body.subscriptionId !== null && typeof body.subscriptionId !== "string")) {
      throw new PaymentWebhookVerificationError("malformed-payload");
    }
    const checkout = body.checkout ?? null;
    if (checkout !== null && (typeof checkout.checkoutId !== "string" || checkout.checkoutId === "" || !["completed", "expired"].includes(checkout.outcome))) {
      throw new PaymentWebhookVerificationError("malformed-payload");
    }
    return { eventId: body.id, type: body.type, payloadSha256: sha256(rawBody), subscriptionId: body.subscriptionId ?? null, checkout: checkout === null ? null : { checkoutId: checkout.checkoutId, outcome: checkout.outcome } };
  }

  async cancelSubscription(subscriptionId: string, options: { idempotencyKey: string }): Promise<void> {
    if (this.unavailable) throw new PaymentProviderUnavailableError("cancelSubscription");
    if (this.cancellations.has(options.idempotencyKey)) return;
    this.cancellations.set(options.idempotencyKey, subscriptionId);
    const stored = this.subscriptions.get(subscriptionId);
    if (stored === undefined || stored.status === "canceled") return;
    this.subscriptions.set(subscriptionId, { ...stored, status: "canceled", cancelAtPeriodEnd: false, endedAtMs: this.now(), entitlements: [] });
  }

  async closeCustomer(customerId: string, options: { idempotencyKey: string }): Promise<void> {
    if (this.unavailable) throw new PaymentProviderUnavailableError("closeCustomer");
    if (!this.customerClosures.has(options.idempotencyKey)) this.customerClosures.set(options.idempotencyKey, customerId);
  }

  /**
   * One invoice per subscription of the customer, for the subscription's
   * current paid period (the 30 days ending where `paidThroughMs` says), so
   * the same state always gives the same invoices. The fake knows no prices:
   * every amount is 0. A subscription never paid through anything gets none.
   */
  async listInvoices(customerId: string): Promise<CommerceInvoice[]> {
    const invoices: CommerceInvoice[] = [];
    for (const subscription of this.subscriptions.values()) {
      if (subscription.customerId !== customerId || subscription.paidThroughMs === null) continue;
      const periodStartMs = subscription.paidThroughMs - FAKE_INVOICE_PERIOD_MS;
      invoices.push({
        invoiceId: `fake_in_${subscription.subscriptionId}_${subscription.paidThroughMs}`,
        customerId,
        subscriptionId: subscription.subscriptionId,
        status: "paid",
        currency: "usd",
        amountDueMinor: 0,
        amountPaidMinor: 0,
        periodStartMs,
        periodEndMs: subscription.paidThroughMs,
        finalizedAtMs: periodStartMs,
        hostedUrl: `https://invoice.fake.invalid/${encodeURIComponent(subscription.subscriptionId)}`,
        pdfUrl: null
      });
    }
    return invoices.sort((a, b) => b.periodEndMs - a.periodEndMs);
  }

  async getSubscription(subscriptionId: string): Promise<ProviderSubscriptionFetch | null> {
    this.fetches.set(subscriptionId, (this.fetches.get(subscriptionId) ?? 0) + 1);
    const stored = this.subscriptions.get(subscriptionId);
    if (stored === undefined) return null;
    const subscription = { ...structuredClone(stored), verifiedAtMs: this.now() };
    return { subscription, payloadSha256: sha256(JSON.stringify(subscription)) };
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
