import { readFile } from "node:fs/promises";
import { activeServerSettings, isServerSettingsLayer, serverSetting, type ServerSettingsLayer } from "fluxiq";
import { DockerEnvironmentDriver, FakeEnvironmentDriver, nodeDockerCommandRunner } from "fluxiq/platform";
import type { EnvironmentDriver } from "fluxiq/platform";
import { resolveFluxIQDeploymentSettings } from "fluxiq/platform/profile";
import { computeEnvironmentDriver } from "../../compute";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The driver the hosted controller allocates with, named by
 * `server.environments.driver`:
 *
 * - `docker`: one runner container per environment (the local simulation of
 *   production), configured by `server.environments.docker.{project,image,network}`,
 *   with optional limits (`server.environments.runner.{memory,cpus,pids,stopSeconds}`).
 *   Runners reach the gateway through the public origin; a rehearsal whose name
 *   only this machine knows names `server.environments.runner.resolveTo` and
 *   `server.environments.runner.authorityFile`.
 * - `fake`: in memory, for tests and local runs; the composition refuses it
 *   on the `service` profile.
 * - `compute`: environments on compute hosts, placed by this process's
 *   compute composition (`server/compute`), which the first call starts.
 *
 * Unset, unknown or incomplete throws, naming the setting: a controller never
 * runs on a guessed driver.
 */
export function environmentDriverFromEnv(
  envOrServer: Env | ServerSettingsLayer = process.env,
  explicitServer?: ServerSettingsLayer
): EnvironmentDriver {
  const env: Env = isServerSettingsLayer(envOrServer) ? {} : envOrServer;
  const server = activeServerSettings(envOrServer, explicitServer);
  const name = serverSetting<string>("server.environments.driver", server)?.trim();
  if (name === "fake") return new FakeEnvironmentDriver();
  if (name === "docker") return dockerDriver(env, server);
  if (name === "compute") return computeEnvironmentDriver();
  throw new Error(name ? `environments.driver_unknown: server.environments.driver names "${name}"; only "compute", "docker" and "fake" can be built from configuration.` : "environments.driver_unset: server.environments.driver names no environment driver.");
}

function dockerDriver(env: Env, server: ServerSettingsLayer): EnvironmentDriver {
  const settings = resolveFluxIQDeploymentSettings(env, server);
  const authorityFile = optionalText(server, "server.environments.runner.authorityFile");
  return new DockerEnvironmentDriver({
    docker: nodeDockerCommandRunner(),
    project: requiredText(server, "server.environments.docker.project"),
    image: requiredText(server, "server.environments.docker.image"),
    network: requiredText(server, "server.environments.docker.network"),
    reach: {
      publicOrigin: settings.publicOrigin,
      gatewayUrl: settings.gateway.publicUrl,
      resolveOriginTo: optionalText(server, "server.environments.runner.resolveTo"),
      readAuthority: authorityFile === null ? null : async () => {
        const pem = await readFile(authorityFile, "utf8").catch((error: NodeJS.ErrnoException) => {
          throw new Error(`environments.runner_authority_missing: server.environments.runner.authorityFile (${authorityFile}) could not be read (${error.code ?? "error"}); the deployment exports it once its proxy has a certificate.`);
        });
        if (!pem.includes("BEGIN CERTIFICATE")) throw new Error("environments.runner_authority_invalid: server.environments.runner.authorityFile holds no certificate.");
        return pem;
      }
    },
    limits: {
      memory: optionalText(server, "server.environments.runner.memory") ?? "1g",
      cpus: optionalText(server, "server.environments.runner.cpus") ?? "1",
      pids: count(server, "server.environments.runner.pids", 512)
    },
    stopTimeoutSeconds: count(server, "server.environments.runner.stopSeconds", 20)
  });
}

function optionalText(server: ServerSettingsLayer, key: string): string | null {
  const value = serverSetting<string>(key, server)?.trim();
  return value ? value : null;
}

function requiredText(server: ServerSettingsLayer, key: string): string {
  const value = optionalText(server, key);
  if (value === null) throw new Error(`environments.driver_incomplete: the docker driver needs ${key}.`);
  return value;
}

function count(server: ServerSettingsLayer, key: string, fallback: number): number {
  const value = serverSetting<unknown>(key, server);
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`environments.driver_incomplete: ${key} must be a whole number of at least 1.`);
  }
  return value;
}
