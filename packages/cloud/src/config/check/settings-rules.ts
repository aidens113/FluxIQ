import type { CloudConfigFile, CloudConfigIssue } from "../types.ts";

/** Settings the deployment's config says in its own words, so one is never written twice with two values. */
const SAID_ELSEWHERE: Readonly<Record<string, string>> = {
  profile: "is set by the config's own mode",
  signup: "is set by the config's own signup"
};

/** The rules of the `settings` block that only this config can check; Core checks every value when it starts. */
export function checkSettingsRules(file: CloudConfigFile): CloudConfigIssue[] {
  const server = file.settings?.["server"];
  if (typeof server !== "object" || server === null) return [];
  return Object.entries(SAID_ELSEWHERE)
    .filter(([name]) => Object.hasOwn(server, name))
    .map(([name, message]) => ({ path: `settings.server.${name}`, message }));
}
