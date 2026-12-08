import type { CloudBillingLineFile, CloudConfigFile, CloudConfigIssue } from "../types.ts";

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

/**
 * The rules of the `billing` section and of the secret files it needs, run
 * after the schema passed. They mirror what Core's commerce configuration
 * refuses, so a bad value fails here naming the field, not at Core's start,
 * and they keep a production config off the fake provider.
 */
export function checkBillingRules(file: CloudConfigFile): CloudConfigIssue[] {
  const billing = file.billing;
  // A self-hosted server bills nothing; checkModeRules refuses the section there.
  if (billing === undefined || file.mode === "self-hosted") return [];
  const issues: CloudConfigIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  const paymentsSink = file.sinks?.payments === true;
  if (billing.provider === "fake" && file.profile !== "local") add("billing.provider", 'must be "stripe" on the production profile: the fake provider takes no real money');
  const webhookSecretFile = file.payments?.webhookSecretFile;
  if (!paymentsSink && webhookSecretFile === undefined) {
    add("payments.webhookSecretFile", "is required with billing unless the stripe-mock sink runs: it is the signing secret of this endpoint");
  }
  if (paymentsSink && webhookSecretFile !== undefined) add("payments.webhookSecretFile", "is generated while the stripe-mock sink runs; leave it out");
  if (billing.maxVerificationAgeMs !== undefined && billing.maxVerificationAgeMs <= billing.refreshAfterMs) {
    add("billing.maxVerificationAgeMs", `must exceed billing.refreshAfterMs (${billing.refreshAfterMs}): admission would refuse a subscription before it is due to be refreshed`);
  }
  const plans = Object.entries(billing.plans);
  if (plans.length === 0) add("billing.plans", "must name at least one plan");
  const prices = new Map<string, string>();
  for (const [planId, plan] of plans) {
    if (!IDENTIFIER.test(planId)) add(`billing.plans.${planId}`, "is not a valid plan id (letters, digits, dot, dash, underscore)");
    const inline = plan.priceId !== undefined || plan.unit !== undefined || plan.quantity !== undefined || plan.grants !== undefined;
    if (plan.lines !== undefined && inline) add(`billing.plans.${planId}`, "writes its price inline and as lines: use one or the other (inline priceId, unit, quantity and grants for a single price, or lines for several)");
    const lines: { at: string; line: CloudBillingLineFile }[] = plan.lines !== undefined
      ? plan.lines.map((line, index) => ({ at: `billing.plans.${planId}.lines[${index}]`, line }))
      : [{ at: `billing.plans.${planId}`, line: { priceId: plan.priceId ?? "", unit: plan.unit, quantity: plan.quantity, grants: plan.grants ?? [] } }];
    if (plan.lines === undefined) {
      if (plan.priceId === undefined) add(`billing.plans.${planId}.priceId`, "is required (or write the plan as lines)");
      if (plan.grants === undefined) add(`billing.plans.${planId}.grants`, "is required (or write the plan as lines)");
    }
    for (const { at, line } of lines) {
      if (plan.lines === undefined && (plan.priceId === undefined || plan.grants === undefined)) continue;
      const owner = prices.get(line.priceId);
      if (owner !== undefined) add(`${at}.priceId`, `is used by ${owner}: each price is sold once across every plan`);
      else prices.set(line.priceId, at);
      checkLine(at, line, add);
    }
  }
  return issues;
}

/** The rules of one price: what its unit needs of its grants, and each grant's own shape. */
function checkLine(at: string, line: CloudBillingLineFile, add: (path: string, message: string) => void): void {
  const unit = line.unit ?? "flat";
  if (unit === "dedicated-browser" && !line.grants.some((grant) => grant.allocation === "dedicated")) {
    add(`${at}.grants`, 'must include a dedicated grant: a "dedicated-browser" price counts dedicated browsers');
  }
  if (unit === "seat" && !line.grants.some((grant) => grant.allocation === "control" && grant.capabilities.includes("iam.organisation"))) {
    add(`${at}.grants`, 'must include the seat grant: a "seat" price counts organisation seats, granted as allocation "control" with the capability "iam.organisation"');
  }
  if (unit === "flat" && (line.quantity ?? 1) !== 1) add(`${at}.quantity`, "must be 1 for a flat price: it counts nothing");
  line.grants.forEach((grant, index) => {
    const here = `${at}.grants[${index}]`;
    const regions = grant.regions ?? [];
    if (grant.allocation !== "control" && regions.length === 0) add(`${here}.regions`, "must name a region unless the allocation is control");
    if (new Set(grant.capabilities).size !== grant.capabilities.length) add(`${here}.capabilities`, "has a duplicate");
    if (new Set(regions).size !== regions.length) add(`${here}.regions`, "has a duplicate");
  });
}
