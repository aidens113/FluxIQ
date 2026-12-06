import type { FluxIQProfile } from "@fluxiq/contracts/platform";
import { serverSetting, type ServerSettingsLayer } from "../../server-settings/layer/index.ts";

/** The canonical public origin (`server.publicOrigin`): required off `local`, https on `service`. */
export function resolvePublicOrigin(profile: FluxIQProfile, env: Readonly<Record<string, string | undefined>>, server?: ServerSettingsLayer): string {
  const raw = serverSetting<string>("server.publicOrigin", server)?.trim() ?? "";
  if (raw === "") {
    if (profile !== "local") throw new Error(`server.publicOrigin is required on the ${profile} profile.`);
    return `http://127.0.0.1:${env.PORT?.trim() || 3000}`;
  }
  let originUrl: URL;
  try {
    originUrl = new URL(raw);
  } catch {
    throw new Error("server.publicOrigin must be an absolute http(s) origin.");
  }
  if (originUrl.protocol !== "https:" && originUrl.protocol !== "http:") throw new Error("server.publicOrigin must be an http(s) origin.");
  if (profile === "service" && originUrl.protocol !== "https:") throw new Error("server.publicOrigin must be https on the service profile.");
  return originUrl.origin;
}
