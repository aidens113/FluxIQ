import type { CloudConfig } from "../../config/index.ts";

/** Core's client gateway port inside the container, where Caddy reaches it (deploy/caddy/Caddyfile.example). */
const GATEWAY_PORT = 4777;
/** The provisioning listener's port on its private network (deploy/compose/service.compose.yml). */
const PROVISIONING_PORT = 4780;

/**
 * The `server` block of the deployment's fluxiq.settings.json: the
 * server-layer settings Core reads only from its settings file (profile,
 * public origin, proxy trust, setup code file, the client gateway's bind and
 * origins, sign-up, the provisioning listener, mail and the docker
 * environment driver). Every value comes from the deployment's own config;
 * files are named by their mount path under /run/secrets and no secret is
 * written here. The gateway binds every interface of the container so Caddy
 * reaches it on the edge network; it is never published.
 */
export function renderServerSettings(
  config: CloudConfig,
  publicOrigin: string,
  mailSecrets: { smtpPassword: string | null; emailApiKey: string | null },
  environments: { image: string; network: string; authorityFile: string | null } | null
): Record<string, unknown> {
  const service = config.mode === "service";
  const email: Record<string, unknown> = { sender: config.email.smtp ?? "resend", from: config.email.from };
  if (config.email.username !== null && mailSecrets.smtpPassword !== null) {
    email["smtpUsername"] = config.email.username;
    email["smtpPasswordFile"] = `/run/secrets/${mailSecrets.smtpPassword}`;
  }
  if (mailSecrets.emailApiKey !== null) email["apiKeyFile"] = `/run/secrets/${mailSecrets.emailApiKey}`;
  return {
    profile: config.mode,
    publicOrigin,
    trustProxy: true,
    setupCodeFile: "/run/secrets/setup_code",
    gateway: { host: "0.0.0.0", port: GATEWAY_PORT, allowedOrigins: [...config.gateway.allowedOrigins] },
    ...(service ? {
      signup: config.signup,
      provisioning: {
        tokenFile: "/run/secrets/provisioning_token",
        listen: `${config.provisioning.address}:${PROVISIONING_PORT}`,
        allowedCidrs: [config.provisioning.subnet]
      }
    } : {}),
    email,
    ...(environments === null || config.environments === null ? {} : { environments: environmentSettings(config, environments) })
  };
}

function environmentSettings(config: CloudConfig, environments: { image: string; network: string; authorityFile: string | null }): Record<string, unknown> {
  const limits = config.environments?.limits;
  const runner: Record<string, unknown> = { memory: limits?.memory, cpus: limits?.cpus, pids: limits?.pids };
  // A rehearsal's name is in no DNS: runners reach it where the engine's host publishes Caddy, through the public origin.
  if (config.profile === "local") runner["resolveTo"] = "host.docker.internal";
  if (environments.authorityFile !== null) runner["authorityFile"] = environments.authorityFile;
  return {
    driver: "docker",
    clientDomain: config.environments?.clientDomain,
    docker: { project: config.project, image: environments.image, network: environments.network },
    runner
  };
}
