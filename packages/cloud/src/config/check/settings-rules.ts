import type { CloudConfigFile, CloudConfigIssue } from "../types.ts";
import { writtenSettings } from "./written-settings.ts";

/**
 * Server settings the package writes from the config's own words
 * (renderServerSettings), by their path under `settings.server`, so one is
 * never written twice with two values. `profile` is not here: it may be
 * written, and must then be the one the mode runs (checkSettingsRules).
 */
const SAID_ELSEWHERE: Readonly<Record<string, string>> = {
  signup: "is set by the config's own signup",
  publicOrigin: "is set by the config's domain and ports",
  trustProxy: "is set by the package: Caddy is always in front",
  setupCodeFile: "is set by the package: the setup code is a generated secret",
  "gateway.host": "is set by the package: the gateway is reached through Caddy",
  "gateway.port": "is set by the package: the gateway is reached through Caddy",
  "gateway.allowedOrigins": "is set by the config's gateway.allowedOrigins",
  provisioning: "is set by the config's mode and provisioning",
  email: "is set by the config's email",
  environments: "is set by the config's environments"
};

/**
 * The rules of the `settings` block that only this config can check; Core
 * checks every value when it starts. A setting may be written nested or named
 * with dots, as Core reads both. `server.profile` may be written, and must be
 * the profile the config's mode runs (`service` or `self-hosted`), since the
 * mode decides what the package deploys; any other is refused by its path, as
 * is any other server value the package derives.
 */
export function checkSettingsRules(file: CloudConfigFile): CloudConfigIssue[] {
  if (typeof file.settings !== "object" || file.settings === null) return [];
  const written = writtenSettings(file.settings).filter((setting) => setting.path.startsWith("server."));
  const issues: CloudConfigIssue[] = [];
  const mode = file.mode ?? "service";
  for (const { path, value } of written) {
    if (path === "server.profile" && value !== mode) issues.push({ path: "settings.server.profile", message: `is ${JSON.stringify(value)}, but mode "${mode}" runs the "${mode}" profile: write "${mode}" or leave it out` });
  }
  for (const [name, message] of Object.entries(SAID_ELSEWHERE)) {
    const at = `server.${name}`;
    if (written.some(({ path }) => path === at || path.startsWith(`${at}.`))) issues.push({ path: `settings.${at}`, message });
  }
  return issues;
}
