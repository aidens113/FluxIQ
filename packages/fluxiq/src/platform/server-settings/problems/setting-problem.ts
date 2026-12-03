import type { SettingsIssue } from "@fluxiq/contracts/settings";
import { SERVER_FILE_REGISTRY } from "../registry/index.ts";
import { namesASecret } from "./secret-name.ts";
import type { ServerSettingsProblem } from "./types.ts";
import { valueProblem } from "./value-problem.ts";

const SECRET = "is a secret, and the settings file never holds one. Model keys go in the panel's Settings, under Model keys; a secret the server itself needs goes in a file of its own that a server variable names.";

/** One issue of the registry's check, as the person whose file it is should read it. `settings` is the file's own values. */
export function settingProblem(issue: SettingsIssue, settings: Readonly<Record<string, unknown>>): ServerSettingsProblem {
  const at = ["settings", ...issue.path].join(".");
  if (issue.code === "settings.unknown") return { at, problem: issue.path.some((name) => namesASecret(String(name))) ? SECRET : issue.message };
  if (issue.code !== "settings.invalid") return { at, problem: issue.message };
  const definition = SERVER_FILE_REGISTRY.find(({ key }) => key.split(".").every((name, index) => issue.path[index] === name));
  if (definition === undefined) return { at, problem: issue.message };
  const depth = definition.key.split(".").length;
  const value = issue.path.slice(0, depth).reduce<unknown>((node, name) => (node as Record<string, unknown> | undefined)?.[name], settings);
  return { at, problem: valueProblem(definition, value, issue.path.slice(depth)) ?? issue.message };
}
