import path from "node:path";
import { checkAgainstSchema, checkBillingRules, checkEnvironmentRules, checkModeRules, checkProfileRules, checkRemoteRules, checkSettingsRules, type SchemaNode } from "./check/index.ts";
import { CLOUD_CONFIG_SCHEMA } from "./cloud-config-schema.ts";
import { CloudConfigError } from "./cloud-config-error.ts";
import { resolveConfigPath } from "./resolve-config-path.ts";
import type { CloudBilling, CloudConfig, CloudConfigFile, CloudEnvironments, CloudRemote } from "./types.ts";

/** The images used when a config names none. Pinned, so a rebuild is the same stack. */
// Pebble publishes moving tags only ("latest", "2"), so it is pinned by digest (version 2, built 2026-11-11).
const DEFAULT_IMAGES = { core: "fluxiq-cloud/core", runner: "fluxiq-cloud/runner", caddy: "caddy:2.10-alpine", mailpit: "axllent/mailpit:v1.33.1", stripeMock: "stripe/stripe-mock:v0.205.0", pebble: "ghcr.io/letsencrypt/pebble@sha256:0c81f05db371f436c97fb894bd6d2ab8fc9c8e2ce40f8bef8a8e15941bcd75ef" };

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
  const ruleIssues = [...checkModeRules(value), ...checkProfileRules(value), ...checkBillingRules(value), ...checkEnvironmentRules(value), ...checkRemoteRules(value), ...checkSettingsRules(value)];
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
    email: {
      from: value.email.from,
      smtp: value.email.smtp ?? null,
      username: value.email.username ?? null,
      passwordFile: value.email.passwordFile === undefined ? null : at(value.email.passwordFile),
      resendApiKeyFile: value.email.resendApiKeyFile === undefined ? null : at(value.email.resendApiKeyFile)
    },
    payments: value.payments === undefined ? null : {
      apiBase: value.payments.apiBase,
      secretKeyFile: value.payments.secretKeyFile === undefined ? null : at(value.payments.secretKeyFile),
      webhookSecretFile: value.payments.webhookSecretFile === undefined ? null : at(value.payments.webhookSecretFile)
    },
    billing: resolveBilling(value),
    settings: value.settings ?? null,
    sinks: { mail: value.sinks?.mail ?? false, payments: value.sinks?.payments ?? false, acme: value.sinks?.acme ?? false, mailUiPort: value.sinks?.mailUiPort ?? 8025 },
    secretsDir: value.secrets?.dir === undefined ? `${stateDir}/secrets` : at(value.secrets.dir),
    remote: resolveRemote(value, at),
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
    prepare: (environments.runner.prepare ?? []).map((command) => [...command]),
    limits: { memory: environments.limits?.memory ?? "1g", cpus: environments.limits?.cpus ?? "1", pids: environments.limits?.pids ?? 512 }
  };
}

function resolveRemote(value: CloudConfigFile, at: (relative: string) => string): CloudRemote | null {
  const remote = value.remote;
  if (remote === undefined) return null;
  return { host: remote.host, port: remote.port ?? 22, user: remote.user, identityFile: at(remote.identityFile), knownHostsFile: at(remote.knownHostsFile), dir: remote.dir };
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
    plans: Object.fromEntries(Object.entries(billing.plans).map(([id, plan]) => [id, {
      name: plan.name ?? null,
      priceId: plan.priceId,
      unit: plan.unit ?? "flat",
      quantity: plan.quantity ?? 1,
      grants: plan.grants.map((grant) => ({ key: grant.key, allocation: grant.allocation, capabilities: [...grant.capabilities], regions: [...(grant.regions ?? [])] }))
    }]))
  };
}
