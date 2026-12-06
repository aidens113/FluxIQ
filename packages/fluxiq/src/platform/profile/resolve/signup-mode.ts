import type { FluxIQProfile } from "@fluxiq/contracts/platform";
import { serverSetting, type ServerSettingsLayer } from "../../server-settings/layer/index.ts";

/**
 * Whether Core's own sign-up screen (`/signup`) is open (`server.signup`):
 * `off` (the default) or `open`; any other value throws, naming the setting.
 * Honoured only on `service`, the multi-tenant profile; on `local` and
 * `self-hosted` it stays closed whatever the value.
 */
export function resolveSignupMode(profile: FluxIQProfile, server?: ServerSettingsLayer): "off" | "open" {
  const raw = serverSetting<unknown>("server.signup", server);
  if (raw !== undefined && raw !== "off" && raw !== "open") throw new Error("server.signup must be off or open.");
  return raw === "open" && profile === "service" ? "open" : "off";
}
