import { activeServerSettings, isServerSettingsLayer, serverSetting, type ServerSettingsLayer } from "fluxiq";
import { parseListenAddress } from "./bind";
import { ProvisioningListenerConfigError } from "./provisioning-listener-config-error";
import { startProvisioningListener } from "./start-provisioning-listener";
import type { ProvisioningListenerHandle, ProvisioningListenerOptions, ProvisioningListenerServices } from "./types";

/** Defaults the panel and the client gateway use when unset. */
const DEFAULT_PANEL_PORT = 3000;
const DEFAULT_CLIENT_GATEWAY_PORT = 4777;

type Env = Readonly<Record<string, string | undefined>>;

/** What a caller may override besides the server settings layer (tests). */
export type ProvisioningListenerEnvOverrides = Pick<ProvisioningListenerOptions, "log" | "now" | "rateLimit" | "drainMs"> & {
  serverSettings?: ServerSettingsLayer;
};

/**
 * Starts the private listener from the server settings layer, or answers null
 * when it is off. It is off unless `server.provisioning.tokenFile` is set; then
 * `server.provisioning.listen` (`host:port`) is required, and
 * `server.provisioning.allowedCidrs` replaces the default loopback and private
 * ranges. The panel's port (`PORT`, default 3000) and the client gateway's
 * (`server.gateway.port`, default 4777) are refused.
 */
export async function startProvisioningListenerFromEnv(
  envOrServer: Env | ServerSettingsLayer,
  getServices: () => Promise<ProvisioningListenerServices>,
  overrides: ProvisioningListenerEnvOverrides = {}
): Promise<ProvisioningListenerHandle | null> {
  const env: Env = isServerSettingsLayer(envOrServer) ? {} : envOrServer;
  const server = activeServerSettings(envOrServer, overrides.serverSettings);
  const tokenFile = serverSetting<string>("server.provisioning.tokenFile", server)?.trim() ?? "";
  if (tokenFile === "") return null;
  const listenValue = serverSetting<string>("server.provisioning.listen", server)?.trim() ?? "";
  if (listenValue === "") throw new ProvisioningListenerConfigError("server.provisioning.listen (host:port) is required when server.provisioning.tokenFile is set.");
  const { host, port } = parseListenAddress(listenValue);
  const gatewayPort = serverSetting<number>("server.gateway.port", server) ?? DEFAULT_CLIENT_GATEWAY_PORT;
  const options: ProvisioningListenerOptions = {
    host,
    port,
    tokenFile,
    reservedPorts: [
      { port: Number(env.PORT || DEFAULT_PANEL_PORT), owner: "the panel (PORT)" },
      { port: gatewayPort, owner: "the client gateway (server.gateway.port)" }
    ],
    getServices
  };
  const allowedCidrs = cleanCidrList(serverSetting<readonly string[]>("server.provisioning.allowedCidrs", server));
  if (allowedCidrs !== null) options.allowedCidrs = allowedCidrs;
  if (overrides.log !== undefined) options.log = overrides.log;
  if (overrides.now !== undefined) options.now = overrides.now;
  if (overrides.rateLimit !== undefined) options.rateLimit = overrides.rateLimit;
  if (overrides.drainMs !== undefined) options.drainMs = overrides.drainMs;
  return startProvisioningListener(options);
}

/** The trimmed list's entries, or null when unset or empty (the default ranges apply). */
function cleanCidrList(value: readonly string[] | undefined): string[] | null {
  if (!Array.isArray(value)) return null;
  const entries = value.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
  return entries.length === 0 ? null : entries;
}
