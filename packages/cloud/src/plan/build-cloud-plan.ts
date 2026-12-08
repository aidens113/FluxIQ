import type { CloudConfig } from "../config/index.ts";
import { ACME_SINK } from "./acme-sink.ts";
import { COMPOSE_FRAGMENTS } from "./compose-fragments.ts";
import { VIEWER_SOCKET_INSERTION } from "./viewer-socket-insertion.ts";
import { CLOUD_PROJECT_LABEL } from "./project-label.ts";
import { COMMERCE_CONFIG_SECRET, renderCommerceConfig, renderComposeEnv, renderOverride, renderPebbleConfig, renderServerSettings, renderServiceEnv, renderSettingsFile, renderSinks, SETTINGS_FILE_NAME } from "./render/index.ts";
import type { CloudPlan, ComposeFragment, PlannedEnvironments, PlannedFile, PlannedRenderedFile, PlannedSecret } from "./types.ts";

/** The secrets volume's name for the rehearsal's root certificate, which its runners trust. Public, not a secret. */
const RUNNER_AUTHORITY_SECRET = "runner_authority";

/** Where the remote driver writes the bundle inside the configured folder on the host. */
const REMOTE_BUNDLE_FOLDER = "deploy";

/**
 * Plans a deployment from its config: the bundle of files Compose runs (the
 * Core checkout's deploy/compose/<mode>.compose.yml and Caddyfile, copied
 * unchanged, the deploy/compose fragments the config chooses, plus the
 * generated override, sinks file and env files), the images, networks,
 * volumes and secrets. Pure and deterministic: the same config and version
 * always give the same plan, byte for byte. `deployFilesDir` is where the
 * deploy/ files are copied from: the source checkout itself for `up`, which
 * builds from it on this machine; `render` for another machine may read them
 * from the checkout it runs in. `fragments` is the table of optional Compose
 * fragments (COMPOSE_FRAGMENTS).
 */
export function buildCloudPlan(config: CloudConfig, packageVersion: string, deployFilesDir = `${config.sourceRoot}/deploy`, fragments: readonly ComposeFragment[] = COMPOSE_FRAGMENTS): CloudPlan {
  const { project } = config;
  const deployDir = `${config.sourceRoot}/deploy`;
  const coreImage = `${config.images.core}:${packageVersion}`;
  const selfHosted = config.mode === "self-hosted";
  // A self-hosted server has no provisioning listener, so no provisioning network.
  const networks = { edge: `${project}_edge`, provisioning: selfHosted ? null : `${project}_provisioning`, runners: `${project}_runners` };
  const publicOrigin = `https://${config.domain}${config.ports.https === 443 ? "" : `:${config.ports.https}`}`;
  const secrets = plannedSecrets(config);
  const smtpSecret = secrets.find((secret) => secret.name === "email_smtp_password")?.name ?? null;
  const emailApiKeySecret = secrets.find((secret) => secret.name === "email_api_key")?.name ?? null;
  const baseCompose = `compose/${config.mode}.compose.yml`;
  const envFile = `env/${config.mode}.env`;
  const chosenFragments = fragments.filter((fragment) => fragment.when(config)).map((fragment) => `compose/${fragment.file}`);
  const composeFiles = [baseCompose, "compose/cloud.override.yml", ...chosenFragments];
  const sinks = config.sinks.mail || config.sinks.payments || config.sinks.acme;
  if (sinks) composeFiles.push("compose/sinks.compose.yml");
  const services = ["fluxiq", "caddy", ...(config.sinks.mail ? ["mailpit"] : []), ...(config.sinks.payments ? ["stripe-mock"] : []), ...(config.sinks.acme ? ["pebble"] : [])];
  const pulledImages = [config.images.caddy, ...(config.sinks.mail ? [config.images.mailpit] : []), ...(config.sinks.payments ? [config.images.stripeMock] : []), ...(config.sinks.acme ? [config.images.pebble] : [])];
  // A rehearsal's root (Caddy's local authority, or the Pebble sink's) is exported for clients to pin and handed to its runners.
  const rehearsalRoot = config.tls.mode === "internal" || config.sinks.acme;

  const environments: PlannedEnvironments | null = config.environments === null ? null : {
    image: `${config.images.runner}:${packageVersion}`,
    context: config.environments.runnerContext,
    dockerfile: config.environments.runnerDockerfile,
    prepare: config.environments.prepare,
    authoritySecret: rehearsalRoot ? RUNNER_AUTHORITY_SECRET : null
  };
  const commerce = renderCommerceConfig(config);
  const runnerSettings = environments === null ? null : { image: environments.image, network: networks.runners, authorityFile: environments.authoritySecret === null ? null : `/run/secrets/${environments.authoritySecret}` };
  const settings = renderSettingsFile(config, renderServerSettings(config, publicOrigin, { smtpPassword: smtpSecret, emailApiKey: emailApiKeySecret }, runnerSettings));
  const renderedFiles: PlannedRenderedFile[] = [
    ...(commerce === null ? [] : [{ name: COMMERCE_CONFIG_SECRET, bundlePath: "env/commerce.json", content: commerce }]),
    { name: SETTINGS_FILE_NAME, bundlePath: "env/fluxiq.settings.json", content: settings }
  ];

  const caddyfile = `${deployFilesDir}/caddy/Caddyfile.example`;
  const files: Record<string, PlannedFile> = {
    "caddy/Caddyfile": { copyFrom: caddyfile, insertions: [...(config.sinks.acme ? ACME_SINK.caddyfileInsertions : []), VIEWER_SOCKET_INSERTION] },
    "compose/cloud.override.yml": { content: renderOverride(config.mode, environments !== null) },
    "compose/compose.env": { content: renderComposeEnv(config, coreImage, networks.provisioning, environments !== null) },
    [baseCompose]: { copyFrom: `${deployFilesDir}/${baseCompose}` },
    [envFile]: { content: renderServiceEnv(config, commerce === null ? null : `/run/secrets/${COMMERCE_CONFIG_SECRET}`) }
  };
  for (const fragment of chosenFragments) files[fragment] = { copyFrom: `${deployFilesDir}/${fragment}` };
  for (const file of renderedFiles) files[file.bundlePath] = { content: file.content };
  if (sinks) files["compose/sinks.compose.yml"] = { content: renderSinks(config.sinks) };
  if (config.sinks.acme) files[ACME_SINK.configFile] = { content: renderPebbleConfig() };
  const upCommand = ["docker", "compose", "--project-name", project, "--env-file", "compose/compose.env", ...composeFiles.flatMap((file) => ["--file", file]), "up", "--detach", "--wait"];
  files["deployment.json"] = {
    content: `${JSON.stringify({
      generatedBy: `@fluxiq/cloud@${packageVersion}`,
      project, profile: config.profile, mode: config.mode, publicOrigin, image: coreImage,
      label: `${CLOUD_PROJECT_LABEL}=${project}`,
      composeFiles, composeEnvFile: "compose/compose.env",
      secretsVolume: `${project}_secrets`,
      secrets: secrets.map((secret) => ({ name: secret.name, file: secret.file })),
      renderedFiles: renderedFiles.map((file) => ({ name: file.name, file: file.bundlePath })),
      run: "Create the secrets volume with the project label and copy each secret file into it as <name>, and each rendered file (from this folder) as its name, all owned by 1000:1000 with mode 0400 (fluxiq-cloud up does both); then, from this folder:",
      upCommand
    }, null, 2)}\n`
  };

  const bundleDir = `${config.stateDir}/deploy`;
  return {
    config, project, packageVersion, publicOrigin,
    stateFile: `${config.stateDir}/state.json`,
    bundleDir,
    composeDir: config.remote === null ? bundleDir : `${config.remote.dir}/${REMOTE_BUNDLE_FOLDER}`,
    connectHost: config.remote?.host ?? "127.0.0.1",
    composeFiles,
    composeEnvFile: "compose/compose.env",
    files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))),
    coreImage,
    pulledImages,
    dockerfile: `${deployDir}/docker/Dockerfile`,
    services,
    networks,
    volumes: ["fluxiq-data", "caddy-data", "caddy-config", ...(config.sinks.acme ? [ACME_SINK.certsVolume] : [])].map((volume) => `${project}_${volume}`),
    secretsVolume: `${project}_secrets`,
    secrets,
    renderedFiles,
    exportedCa: rehearsalRoot ? `${config.stateDir}/certs/root.crt` : null,
    mailUi: config.sinks.mail ? `http://127.0.0.1:${config.sinks.mailUiPort}` : null,
    acmeSink: config.sinks.acme ? { certsVolume: `${project}_${ACME_SINK.certsVolume}`, rootsUrl: ACME_SINK.rootsUrl, caRootInVolume: ACME_SINK.caRootInVolume } : null,
    environments
  };
}

function plannedSecrets(config: CloudConfig): PlannedSecret[] {
  const dir = config.secretsDir;
  const setupCode: PlannedSecret = { name: "setup_code", file: `${dir}/setup-code`, generate: "setup-code" };
  const mail: PlannedSecret[] = [];
  if (config.email.passwordFile !== null) mail.push({ name: "email_smtp_password", file: config.email.passwordFile, generate: "operator" });
  if (config.email.resendApiKeyFile !== null) mail.push({ name: "email_api_key", file: config.email.resendApiKeyFile, generate: "operator" });
  const payments = config.payments;
  // A self-hosted server mounts only the code that claims its owner account, and its mail credential.
  if (payments === null) return [setupCode, ...mail];
  const secrets: PlannedSecret[] = [
    { name: "provisioning_token", file: `${dir}/provisioning-token`, generate: "token" },
    setupCode,
    { name: "secret_keyring", file: `${dir}/secret-keyring`, generate: "keyring" },
    payments.secretKeyFile === null
      ? { name: "stripe_secret_key", file: `${dir}/stripe-secret-key`, generate: "stripe-mock-key" }
      : { name: "stripe_secret_key", file: payments.secretKeyFile, generate: "operator" }
  ];
  if (config.billing !== null) {
    secrets.push(payments.webhookSecretFile === null
      ? { name: "stripe_webhook_secret", file: `${dir}/stripe-webhook-secret`, generate: "webhook-secret" }
      : { name: "stripe_webhook_secret", file: payments.webhookSecretFile, generate: "operator" });
  }
  return [...secrets, ...mail];
}
