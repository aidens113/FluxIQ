import { mkdtemp, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCloudConfig } from "../../../../config/index.ts";
import type { DriverContext } from "../../../../drivers/index.ts";
import { buildCloudPlan } from "../../../../plan/index.ts";
import type { PinnedCall } from "../../../pinned-https.ts";
import { SECRET, fakeCore } from "../../tests/fake-core.ts";
import { checkBillingJourney } from "../check-billing-journey.ts";

const SESSION = ["fluxiq_session=payer"];
const examples = fileURLToPath(new URL("../../../../../examples/", import.meta.url));

/** The example rehearsal with the fake provider and dedicated browsers, its webhook secret file holding `SECRET`. */
async function fakePlan() {
  const file = `${examples}local-environments.config.json`;
  const plan = buildCloudPlan(parseCloudConfig(readFileSync(file, "utf8"), file), "0.1.0");
  const secret = path.join(await mkdtemp(path.join(tmpdir(), "hcco-billing-")), "webhook-secret");
  await writeFile(secret, `${SECRET}\n`, "utf8");
  return { ...plan, secrets: plan.secrets.map((entry) => (entry.name === "stripe_webhook_secret" ? { ...entry, file: secret } : entry)) };
}

/** Docker answers nothing (no container, no volume left); sleeping returns at once. */
const context: DriverContext = { runner: { run: async () => ({ code: 0, stdout: "", stderr: "" }) }, log: () => undefined, sleep: async () => undefined, platform: process.platform };

type Quirks = { admitBeyondPlan?: boolean; acceptForged?: boolean; redeliveryChanges?: boolean };

/** Core's billing, checkout, webhook and environment routes as a stateful stand-in for the fake provider's team plan. */
function billingCore(quirks: Quirks = {}) {
  let state = "none";
  const seen = new Set<string>();
  const environments: string[] = [];
  const route = (call: PinnedCall): { status: number; body: unknown } => {
    if (call.path.endsWith("/commerce/checkout")) return call.method === "GET" ? { status: 200, body: { ok: true, account: { state } } } : { status: 200, body: { ok: true, checkout: { checkoutId: "fake_cs_1", url: "https://checkout.fake.invalid/fake_cs_1" } } };
    if (call.path.endsWith("/commerce/billing")) {
      return { status: 200, body: { ok: true, account: { state, grants: state === "none" ? [] : [{ key: "cloud.dedicated", allocation: "dedicated", quantity: 2 }], seats: { limit: 5, used: 0 }, usage: { rows: environments.map((environmentId) => ({ meter: "dedicated-environment", unit: "ms", quantity: 60_000, environmentId })) } } } };
    }
    if (call.path.endsWith("/commerce/invoices")) return { status: 200, body: { ok: true, invoices: [{ invoiceId: "fake_in_1", subscriptionId: "fake_sub_fake_cs_1", status: "paid" }] } };
    if (call.path.endsWith("/commerce/portal")) return { status: 200, body: { ok: true, portal: { url: "https://portal.fake.invalid/cus" } } };
    if (call.path.endsWith("/environments")) {
      if (call.method === "GET") return { status: 200, body: { environments: environments.map((environmentId) => ({ environmentId, observed: "running" })) } };
      if (state === "ended") return { status: 402, body: { ok: false, reason: "subscription-ended" } };
      if (environments.length >= 2 && quirks.admitBeyondPlan !== true) return { status: 402, body: { ok: false, reason: "entitlement-exhausted" } };
      environments.push(`env_${environments.length + 1}`);
      return { status: 200, body: { environment: { environmentId: environments.at(-1), observed: "running" } } };
    }
    const body = JSON.parse(call.body ?? "{}") as { id: string; type: string; set?: { cancelAtPeriodEnd?: boolean; periodEnded?: boolean; accountId?: string | null } };
    if (seen.has(body.id) && quirks.redeliveryChanges !== true) return { status: 200, body: { received: true, outcome: "duplicate" } };
    seen.add(body.id);
    if (body.type === "checkout.session.completed") {
      state = "active";
      return { status: 200, body: { received: true, outcome: "applied" } };
    }
    if (typeof body.set?.accountId === "string" && quirks.acceptForged !== true) return { status: 409, body: { error: { code: "commerce.conflict" } } };
    if (body.set?.cancelAtPeriodEnd === true) state = "cancel-at-period-end";
    if (body.set?.periodEnded === true) state = "ended";
    return { status: 200, body: { received: true, outcome: "applied" } };
  };
  return { ...fakeCore(route), environments };
}

describe("checkBillingJourney", () => {
  it("passes when the account pays, races for the last slot, is metered and invoiced, cancels, ignores an older delivery and a forged claim, ends, and is purged", async () => {
    const core = billingCore();
    let deleted = 0;
    const deleteAccount = async () => {
      deleted += 1;
      return "deleted";
    };
    const detail = await checkBillingJourney(core.https, await fakePlan(), context, SESSION, deleteAccount);
    expect(detail).toContain("admitted exactly one");
    expect(deleted).toBe(1);
    expect(core.environments).toHaveLength(2);
    const control = core.calls.filter((call) => (call.body ?? "").includes("fake.subscription.set")).map((call) => JSON.parse(call.body ?? "{}").set);
    expect(control).toEqual([{ cancelAtPeriodEnd: true }, expect.objectContaining({ accountId: expect.stringMatching(/^forged-/u) }), { accountId: null }, { periodEnded: true }]);
    expect(core.calls.filter((call) => call.path.endsWith("/webhook")).every((call) => call.withOrigin === false)).toBe(true);
  });

  it("fails when a third browser is admitted beyond the plan", async () => {
    await expect(checkBillingJourney(billingCore({ admitBeyondPlan: true }).https, await fakePlan(), context, SESSION, async () => "deleted")).rejects.toThrow(/exactly one 200/u);
  });

  it("fails when a forged account claim is accepted", async () => {
    await expect(checkBillingJourney(billingCore({ acceptForged: true }).https, await fakePlan(), context, SESSION, async () => "deleted")).rejects.toThrow(/expected 409/u);
  });

  it("fails when an older delivery is applied again", async () => {
    await expect(checkBillingJourney(billingCore({ redeliveryChanges: true }).https, await fakePlan(), context, SESSION, async () => "deleted")).rejects.toThrow(/was not a duplicate/u);
  });
});
