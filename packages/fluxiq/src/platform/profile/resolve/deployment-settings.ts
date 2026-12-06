import { isPublicClientGatewayBind } from "@fluxiq/contracts/platform";
import { activeServerSettings, isServerSettingsLayer, serverSetting, type ServerSettingsLayer } from "../../server-settings/layer/index.ts";
import type { FluxIQDeploymentSettings } from "../types.ts";
import { parseIntegerSetting } from "./parse-integer-setting.ts";
import { resolveGatewayLimits } from "./gateway-limits.ts";
import { resolveGatewayPublicUrl } from "./gateway-public-url.ts";
import { resolvePublicOrigin } from "./public-origin.ts";
import { resolveFluxIQProfile } from "./resolve-profile.ts";
import { resolveSignupMode } from "./signup-mode.ts";

type Env = Readonly<Record<string, string | undefined>>;

function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

/** Resolves every lane-A deployment setting from the server settings layer (file over default); `PORT` and `NODE_ENV` stay runtime environment values. */
export function resolveFluxIQDeploymentSettings(envOrServer?: Env | ServerSettingsLayer, explicitServer?: ServerSettingsLayer): FluxIQDeploymentSettings {
  const env: Env = envOrServer === undefined || isServerSettingsLayer(envOrServer) ? {} : envOrServer;
  const server = activeServerSettings(envOrServer, explicitServer);
  const profile = resolveFluxIQProfile(server);
  const host = serverSetting<string>("server.gateway.host", server)?.trim() || "127.0.0.1";
  const port = parseIntegerSetting("server.gateway.port", serverSetting("server.gateway.port", server), 4777, false) as number;
  if (port > 65535) throw new Error("server.gateway.port must be at most 65535.");
  const rawPath = serverSetting<string>("server.gateway.path", server)?.trim() || "/client";
  const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  const loopbackBind = isLoopbackHost(host);
  const publicOrigin = resolvePublicOrigin(profile, env, server);
  const httpsOrigin = publicOrigin.startsWith("https:");
  const rawOrigins = serverSetting<readonly string[]>("server.gateway.allowedOrigins", server) ?? [];
  const allowedOrigins = rawOrigins.map((entry) => entry.trim()).filter((entry) => entry !== "");
  const rawLogFormat = serverSetting<string>("server.logFormat", server);
  return {
    profile,
    public: isPublicClientGatewayBind({ profile, loopbackBind }),
    publicOrigin,
    gateway: {
      enabled: serverSetting<boolean>("server.gateway.enabled", server) !== false,
      host,
      port,
      path,
      loopbackBind,
      publicUrl: resolveGatewayPublicUrl({ profile, override: serverSetting<string>("server.gateway.publicUrl", server), host, port, path, publicOrigin }),
      allowedOrigins: allowedOrigins.length > 0 ? allowedOrigins : undefined,
      limits: resolveGatewayLimits(profile, server)
    },
    trustProxy: serverSetting<boolean>("server.trustProxy", server) === true,
    // 0 turns the drain off: SIGTERM closes at once.
    drainSeconds: parseIntegerSetting("server.drainSeconds", serverSetting("server.drainSeconds", server), profile === "local" ? 0 : 30, true) ?? 0,
    session: httpsOrigin ? { name: "__Host-fluxiq_session", secure: true } : { name: "fluxiq_session", secure: env.NODE_ENV === "production" },
    setupCodeFile: serverSetting<string>("server.setupCodeFile", server)?.trim() || null,
    signup: resolveSignupMode(profile, server),
    logFormat: rawLogFormat === "json" || rawLogFormat === "text" ? rawLogFormat : profile === "local" ? "text" : "json"
  };
}
