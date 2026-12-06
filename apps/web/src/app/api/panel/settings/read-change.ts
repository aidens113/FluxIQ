import {
  SERVER_FILE_REGISTRY,
  checkSettingsAtLayer,
  nearestSettingKey,
  nestSettingsValues,
  settingLayersInWords,
  settingProblem,
  type SettingDefinition
} from "fluxiq/settings";
import type { PanelSettingsChange, PanelSettingsProblem } from "./types";

const DEFINITIONS = new Map<string, SettingDefinition<unknown>>(SERVER_FILE_REGISTRY.map((definition) => [definition.key, definition]));

type ReadResult =
  | { readonly ok: true; readonly value: PanelSettingsChange }
  | { readonly ok: false; readonly error: string; readonly problems: readonly PanelSettingsProblem[] };

/**
 * Reads `{ scope: "workspace", values }` or `{ scope: "project", projectId, values }` for
 * `PUT /api/panel/settings`: every value is validated against the registry for the target layer
 * (`null` clears an override at that layer). Unknown keys, server-only keys, pointer records, and
 * out-of-range values are refused in plain words, all problems reported at once.
 */
export function readPanelSettingsChange(body: unknown): ReadResult {
  if (!isPlainObject(body)) return fail("settings", "Send the settings as a JSON object.");
  const scope = readScope(body);
  if (!scope.ok) return scope;
  const allowedFields = new Set(scope.value.kind === "project" ? ["scope", "projectId", "values"] : ["scope", "values"]);
  const extra = Object.keys(body).find((key) => !allowedFields.has(key));
  if (extra !== undefined) return fail(extra, `"${extra}" is not part of a settings change.`);
  if (!isPlainObject(body.values)) return fail("values", "Send values as an object of setting keys and their values.");
  return validateValues(scope.value, body.values);
}

function readScope(body: Record<string, unknown>): { ok: true; value: PanelSettingsChange["scope"] } | { ok: false; error: string; problems: readonly PanelSettingsProblem[] } {
  if (body.scope === "workspace") return { ok: true, value: { kind: "workspace" } };
  if (body.scope !== "project") return fail("scope", 'scope is "workspace" or "project".');
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (projectId === "" || projectId.length > 256) return fail("projectId", "A project's settings need its projectId.");
  return { ok: true, value: { kind: "project", projectId } };
}

function validateValues(scope: PanelSettingsChange["scope"], raw: Record<string, unknown>): ReadResult {
  const layer = scope.kind;
  const values: Record<string, unknown> = {};
  const nonNull: Record<string, unknown> = {};
  const problems: PanelSettingsProblem[] = [];
  let hasBehaviour = false;
  let hasAccess = false;
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    const definition = DEFINITIONS.get(key);
    if (definition === undefined) {
      problems.push(unknownKeyProblem(key));
      continue;
    }
    const layerProblem = checkKeyAtLayer(definition, layer);
    if (layerProblem !== undefined) {
      problems.push(layerProblem);
      continue;
    }
    if (definition.kind === "behaviour") hasBehaviour = true;
    else if (definition.kind === "access") hasAccess = true;
    if (value === null) values[key] = null;
    else nonNull[key] = value;
  }
  if (Object.keys(values).length === 0 && Object.keys(nonNull).length === 0 && problems.length === 0) {
    return fail("values", "Name at least one setting to change or clear.");
  }
  if (Object.keys(nonNull).length > 0) {
    const nested = nestSettingsValues(nonNull);
    const checked = checkSettingsAtLayer({ registry: SERVER_FILE_REGISTRY, layer, values: nested });
    for (const issue of checked.issues) {
      const formatted = settingProblem(issue, nested);
      const rawAt = formatted.at ?? issue.path.join(".");
      const key = rawAt.startsWith("settings.") ? rawAt.slice("settings.".length) : rawAt || "settings";
      problems.push({ key, problem: formatted.problem });
    }
    Object.assign(values, checked.values);
  }
  if (problems.length > 0) {
    return { ok: false, error: problems.map((entry) => `${entry.key}: ${entry.problem}`).join(" "), problems };
  }
  return { ok: true, value: { scope, values, hasBehaviour, hasAccess } };
}

function unknownKeyProblem(key: string): PanelSettingsProblem {
  const near = nearestSettingKey(key, DEFINITIONS.keys());
  const issue = {
    path: key.split("."),
    code: "settings.unknown" as const,
    message: near === undefined ? "is not a setting." : `is not a setting. Did you mean ${near}?`
  };
  const formatted = settingProblem(issue, {});
  return { key, problem: formatted.problem };
}

function checkKeyAtLayer(definition: SettingDefinition<unknown>, layer: "workspace" | "project"): PanelSettingsProblem | undefined {
  if (definition.record !== undefined) return { key: definition.key, problem: `is kept as ${definition.record}, never as a value.` };
  if (definition.layers.includes(layer)) return undefined;
  const allowed = settingLayersInWords(definition.layers);
  const here = settingLayersInWords([layer]);
  if (definition.kind === "access") return { key: definition.key, problem: `is an access setting: only ${allowed} can set it.` };
  if (definition.kind === "server") return { key: definition.key, problem: `is a server setting, read when the server starts; ${here} cannot set it.` };
  return { key: definition.key, problem: `cannot be set for a ${layer}; only ${allowed} can set it.` };
}

function fail(key: string, problem: string): { ok: false; error: string; problems: readonly PanelSettingsProblem[] } {
  return { ok: false, error: problem, problems: [{ key, problem }] };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
