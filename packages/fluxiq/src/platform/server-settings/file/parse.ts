import path from "node:path";
import { checkSettingsAtLayer } from "@fluxiq/contracts/settings";
import { settingProblem, type ServerSettingsProblem } from "../problems/index.ts";
import { SERVER_FILE_REGISTRY } from "../registry/index.ts";
import { ServerSettingsFileError } from "./file-error.ts";
import { jsonErrorPlace } from "./json-error-place.ts";
import type { ServerSettingsFile } from "./types.ts";

const FILE_VERSION = 1;
const PARTS = ["$schema", "version", "settings"];

/**
 * Checks a settings file's text and answers its values, flat, as the server layer. Every problem
 * is reported at once, in a `ServerSettingsFileError`.
 */
export function parseServerSettingsFile(text: string, file: string): ServerSettingsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
  } catch (error) {
    // Only the place: the parser's own words quote the file, which may hold what should not be there.
    throw new ServerSettingsFileError(file, [{ problem: `is not valid JSON${jsonErrorPlace(error)}.` }]);
  }
  if (!isObject(raw)) throw new ServerSettingsFileError(file, [{ problem: `must be one object: { "version": ${FILE_VERSION}, "settings": { ... } }.` }]);
  const problems: ServerSettingsProblem[] = [];
  for (const name of Object.keys(raw)) {
    if (PARTS.includes(name)) continue;
    const isSetting = SERVER_FILE_REGISTRY.some(({ key }) => key === name || key.startsWith(`${name}.`));
    problems.push({ at: name, problem: isSetting ? `is written inside "settings".` : `is not part of a settings file, which holds ${PARTS.map((part) => `"${part}"`).join(", ")}.` });
  }
  if (raw["$schema"] !== undefined && typeof raw["$schema"] !== "string") problems.push({ at: "$schema", problem: "must be text: the address of the schema an editor checks the file with." });
  if (raw["version"] !== FILE_VERSION) problems.push({ at: "version", problem: `must be ${FILE_VERSION}.` });
  let values: Record<string, unknown> = {};
  if (isObject(raw["settings"])) {
    const checked = checkSettingsAtLayer({ registry: SERVER_FILE_REGISTRY, layer: "server", values: raw["settings"] });
    values = checked.values;
    for (const issue of checked.issues) problems.push(settingProblem(issue, raw["settings"]));
  } else {
    problems.push({ at: "settings", problem: "must be an object of setting names and their values." });
  }
  if (problems.length > 0) throw new ServerSettingsFileError(file, problems);
  return Object.freeze({ path: file, count: Object.keys(values).length, layer: Object.freeze({ values: Object.freeze(values), from: path.basename(file) }) });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
