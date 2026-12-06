import { isFluxIQProfile, type FluxIQProfile } from "@fluxiq/contracts/platform";
import { activeServerSettings, serverSetting, type ServerSettingsLayer } from "../../server-settings/layer/index.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** The deployment profile `server.profile` names: unset is `local`; any unknown value throws. */
export function resolveFluxIQProfile(input?: Env | ServerSettingsLayer, server?: ServerSettingsLayer): FluxIQProfile {
  const raw = serverSetting<unknown>("server.profile", activeServerSettings(input, server));
  if (raw === undefined) return "local";
  if (!isFluxIQProfile(raw)) throw new Error("server.profile must be local, self-hosted or service.");
  return raw;
}
