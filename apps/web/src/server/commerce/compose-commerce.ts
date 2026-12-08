import path from "node:path";
import { CloudAdmissionService, CommerceBillingService, CommerceInvoiceService, SQLiteCommerceLedger } from "fluxiq/platform";
import type { CommerceInvoiceSource, PaymentProvider } from "fluxiq/platform";
import { resolveFluxIQDeploymentSettings } from "fluxiq/platform/profile";
import { getFluxIQAfterReload } from "../../lib/fluxiq";
import { hostedCloudAuthorizer, platformWorkspaces } from "../environments/authority";
import { getEnvironmentStore } from "../environments";
import { getEnvironmentHoldings } from "../environments/holdings";
import { cloudAdmissionPolicy } from "./cloud/admission-policy";
import { delegatingCloudAuthorizer } from "./cloud/delegating-authorizer";
import { setCloudAuthorizer } from "./cloud/set-authorizer";
import { commerceCompositions as compositions } from "./compositions";
import type { CommerceComposition } from "./compositions";
import { commerceConfig } from "./config";
import { PlanFakePaymentProvider } from "./fake";
import { createUsageMetering } from "./metering";
import { readSecretFile } from "./read-secret-file";
import { StripePaymentProvider } from "./stripe";
import type { CommerceConfig } from "./types";

/**
 * The commerce composition, built once per FluxIQ root and configuration
 * file: the billing service and cloud admission over ONE ledger and ONE
 * configuration, or null when this server bills nothing. The ledger lives at
 * `<FluxIQ root>/platform/commerce`; secrets are read from the files the
 * configuration names. Admission counts dedicated browsers against the
 * root's environment holdings (what each account's environments hold), and
 * composing installs the hosted IAM resolver (`setCloudAuthorizer`). While
 * composed it reconciles every subscription whose
 * verification is due, so cloud admission's freshness check holds between
 * webhooks.
 */
export async function composedCommerce(): Promise<CommerceComposition | null> {
  const configFile = process.env.FLUXIQ_COMMERCE_CONFIG_FILE?.trim();
  if (!configFile) return null;
  const fluxiq = await getFluxIQAfterReload();
  const root = path.resolve(fluxiq.paths.fluxiq);
  const key = JSON.stringify([root, path.resolve(configFile)]);
  let pending = compositions.get(key);
  if (!pending) {
    pending = compose(root);
    compositions.set(key, pending);
    void pending.catch(() => { if (compositions.get(key) === pending) compositions.delete(key); });
  }
  return pending;
}

/** How often metering observes cloud browsers and stored data; an interval is appended once it has closed. */
const METERING_SAMPLE_MS = 60_000;

async function compose(root: string): Promise<CommerceComposition> {
  const config = commerceConfig();
  if (config === null) throw new Error("commerce.configuration: FLUXIQ_COMMERCE_CONFIG_FILE is not set.");
  const policy = cloudAdmissionPolicy(config);
  const ledger = new SQLiteCommerceLedger({ rootDir: path.join(root, "platform", "commerce") });
  const payments = await provider(config, root);
  const service = new CommerceBillingService({
    ledger,
    provider: payments,
    policy: { allowTrial: config.allowTrial, graceMs: config.graceMs, retentionMs: config.retentionMs },
    refreshAfterMs: config.refreshAfterMs
  });
  const admission = new CloudAdmissionService<unknown>({ deploymentMode: "service", authorize: delegatingCloudAuthorizer, ledger, policy, holdings: getEnvironmentHoldings(root) });
  // The hosted IAM resolver for dedicated environments; with no plan granting one there is no region, and admission refuses them all.
  if (config.region !== null) setCloudAuthorizer(hostedCloudAuthorizer({ workspaces: platformWorkspaces, environments: getEnvironmentStore(root), region: config.region }));
  let running = false;
  const reconcile = async () => {
    if (running) return;
    running = true;
    try {
      const report = await service.reconcileDue();
      for (const failure of report.failed) console.error(`[commerce] reconciliation of ${failure.subscriptionId} failed: ${failure.error}`);
      for (const failure of report.checkoutsFailed) console.error(`[commerce] reconciliation of checkout ${failure.checkoutId} failed: ${failure.error}`);
      for (const checkoutId of report.checkoutsAwaitingCompletion) console.error(`[commerce] checkout ${checkoutId} completed at the provider, which did not name its subscription`);
    } catch (error) {
      console.error(`[commerce] reconciliation pass failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      running = false;
    }
  };
  // Half the refresh interval: a subscription is reconciled within one interval of falling due.
  const timer = setInterval(() => void reconcile(), Math.max(1, Math.floor(config.refreshAfterMs / 2)));
  timer.unref();
  // The account's invoices, read from the provider that bills it; settled ones are kept beside the ledger.
  const invoices = new CommerceInvoiceService({ ledger, sources: { [payments.providerId]: payments }, rootDir: path.join(root, "platform", "commerce") });
  // Usage metering: running intervals of cloud browsers from their state transitions, and data stored, appended once
  // each (unique event ids). This composition exists only on a billing `service`; placement (fleet's
  // `environmentPlacement`) and data stored (cloud-data's `getWorkspaceDataBytes`) are added here when they land.
  const metering = createUsageMetering({ root, deployment: "service" });
  const sample = () => void metering.sample().catch((error: unknown) => console.error(`[commerce] usage metering failed: ${error instanceof Error ? error.message : String(error)}`));
  const meterTimer = setInterval(sample, METERING_SAMPLE_MS);
  meterTimer.unref();
  const stop = () => {
    clearInterval(timer);
    clearInterval(meterTimer);
  };
  // The stores keep their connections between operations (t1121): shutdown closes them rather than leaving them to the idle timer.
  const close = async () => {
    stop();
    await Promise.all([ledger.close(), invoices.close(), metering.close()]);
  };
  return { service, admission, invoices, usage: metering, stop, close };
}

async function provider(config: CommerceConfig, root: string): Promise<PaymentProvider & CommerceInvoiceSource> {
  const webhookSecret = await readSecretFile(config.webhookSecretFile, "webhook secret");
  if (config.provider === "fake") {
    // The fake takes no money, so it serves only an origin on this machine (a `.localhost` rehearsal or the plain panel).
    const host = new URL(resolveFluxIQDeploymentSettings(process.env).publicOrigin).hostname;
    if (host !== "localhost" && !host.endsWith(".localhost") && host !== "127.0.0.1") throw new Error(`commerce.configuration: the fake provider takes no money, so it is refused on ${host}; only an origin on this machine may use it.`);
    // Kept beside the ledger, so the fake still holds what the ledger recorded after a restart, as Stripe would.
    return new PlanFakePaymentProvider({ webhookSecret, plans: config.plans, checkoutLifetimeMs: config.checkoutLifetimeMs, stateFile: path.join(root, "platform", "commerce", "fake-provider.json") });
  }
  return new StripePaymentProvider({
    secretKey: await readSecretFile(config.secretKeyFile!, "Stripe secret key"),
    webhookSecret,
    plans: config.plans,
    apiBaseUrl: config.apiBaseUrl,
    checkoutLifetimeMs: config.checkoutLifetimeMs
  });
}
