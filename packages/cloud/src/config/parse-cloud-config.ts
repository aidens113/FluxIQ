import path from "node:path";
import { checkAgainstSchema, checkBillingRules, checkEnvironmentRules, checkModeRules, checkProfileRules, checkSettingsRules, type SchemaNode } from "./check/index.ts";
import { CLOUD_CONFIG_SCHEMA } from "./cloud-config-schema.ts";
import { CloudConfigError } from "./cloud-config-error.ts";
import { resolveConfigPath } from "./resolve-config-path.ts";
import type { CloudBilling, CloudBillingLine, CloudBillingLineFile, CloudBillingPlanFile, CloudConfig, CloudConfigFile, CloudEnvironments } from "./types.ts";

/** The images used when a config names none. Pinned, so a rebuild is the same stack. */
const DEFAULT_IMAGES = { core: "fluxiq-cloud/core", runner: "fluxiq-cloud/runner", caddy: "caddy:2.10-alpine", mailpit: "axllent/mailpit:v1.33.1", stripeMock: "stripe/stripe-mock:v0.205.0" };

/**
 * Validates a config file's text (schema, then the profile rules) and answers
 * it with every default applied and every path absolute. Every problem is
 * reported at once, in a `CloudConfigError`.
 */
export function parseCloudConfig(text: string, configFile: string): CloudConfig {
  const file = configFile.replace(/\\/gu, "/");
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch (error) { throw new CloudConfigError(file, [{ path: "(the file)", message: `is not valid JSON (${(error as Error).message})` }]); }
  const schemaIssues = checkAgainstSchema(raw, CLOUD_CONFIG_SCHEMA as unknown as SchemaNode);
  if (schemaIssues.length > 0) throw new CloudConfigError(file, schemaIssues);
  const value = raw as CloudConfigFile;
  const ruleIssues = [...checkModeRules(value), ...checkProfileRules(value), ...checkBillingRules(value), ...checkEnvironmentRules(value), ...checkSettingsRules(value)];
  if (ruleIssues.length > 0) throw new CloudConfigError(file, ruleIssues);

  const configDir = path.dirname(path.resolve(configFile));
  const at = (relative: string) => resolveConfigPath(relative, configDir);
  const stateDir = `${at(value.stateDir ?? ".fluxiq/cloud")}/${value.project}`;
  return {
    configFile: file,
    project: value.project,
    profile: value.profile,
    mode: value.mode ?? "service",
    driver: value.driver,
    sourceRoot: at(value.source.root),
    stateDir,
    domain: value.domain,
    ports: { http: value.ports?.http ?? 80, https: value.ports?.https ?? 443 },
    tls: { mode: value.tls.mode, email: value.tls.email, trustLocalCa: value.tls.trustLocalCa ?? false },
    instance: { id: value.instance.id, name: value.instance.name ?? null },
    signUpUrl: value.signUpUrl ?? null,
    signup: value.signup ?? "off",
    gateway: { allowedOrigins: [...value.gateway.allowedOrigins] },
    provisioning: { subnet: value.provisioning?.subnet ?? "172.31.250.0/24", address: value.provisioning?.address ?? "172.31.250.10" },
    email: { from: value.email.from, smtp: value.email.smtp, username: value.email.username ?? null, passwordFile: value.email.passwordFile === undefined ? null : at(value.email.passwordFile) },
    payments: value.payments === undefined ? null : {
      apiBase: value.payments.apiBase,
      secretKeyFile: value.payments.secretKeyFile === undefined ? null : at(value.payments.secretKeyFile),
      webhookSecretFile: value.payments.webhookSecretFile === undefined ? null : at(value.payments.webhookSecretFile)
    },
    billing: resolveBilling(value),
    settings: value.settings ?? null,
    sinks: { mail: value.sinks?.mail ?? false, payments: value.sinks?.payments ?? false, mailUiPort: value.sinks?.mailUiPort ?? 8025 },
    secretsDir: value.secrets?.dir === undefined ? `${stateDir}/secrets` : at(value.secrets.dir),
    environments: resolveEnvironments(value, at),
    images: { ...DEFAULT_IMAGES, ...value.images }
  };
}

function resolveEnvironments(value: CloudConfigFile, at: (relative: string) => string): CloudEnvironments | null {
  const environments = value.environments;
  if (environments === undefined) return null;
  return {
    runnerContext: at(environments.runner.context),
    runnerDockerfile: environments.runner.dockerfile ?? "deploy/runner/Dockerfile",
    clientDomain: environments.runner.domain ?? "web-automation",
    limits: { memory: environments.limits?.memory ?? "1g", cpus: environments.limits?.cpus ?? "1", pids: environments.limits?.pids ?? 512 }
  };
}

function resolveBilling(value: CloudConfigFile): CloudBilling | null {
  const billing = value.billing;
  if (billing === undefined) return null;
  return {
    provider: billing.provider,
    allowTrial: billing.allowTrial,
    graceMs: billing.graceMs,
    retentionMs: billing.retentionMs,
    refreshAfterMs: billing.refreshAfterMs,
    maxVerificationAgeMs: billing.maxVerificationAgeMs ?? null,
    checkoutLifetimeMs: billing.checkoutLifetimeMs ?? null,
    region: billing.region ?? null,
    plans: Object.fromEntries(Object.entries(billing.plans).map(([id, plan]) => [id, { name: plan.name ?? null, lines: linesOf(plan) }]))
  };
}

/** A plan's lines: its `lines`, or the one price written inline (the rules passed, so exactly one is there). */
function linesOf(plan: CloudBillingPlanFile): CloudBillingLine[] {
  const written: CloudBillingLineFile[] = plan.lines ?? [{ priceId: plan.priceId ?? "", unit: plan.unit, quantity: plan.quantity, grants: plan.grants ?? [] }];
  return written.map((line) => ({
    priceId: line.priceId,
    unit: line.unit ?? "flat",
    quantity: line.quantity ?? 1,
    grants: line.grants.map((grant) => ({ key: grant.key, allocation: grant.allocation, capabilities: [...grant.capabilities], regions: [...(grant.regions ?? [])] }))
  }));
}
