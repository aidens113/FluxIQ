import { writtenSettings, type CloudConfig } from "../../config/index.ts";

/** The settings whose values are never maps, so a name with dots inside them is always a path (`server.*`, `panel.*`). */
const PATH_SECTIONS = ["server", "panel"];

/**
 * The deployment's fluxiq.settings.json, which Core reads at start
 * (FLUXIQ_SETTINGS_FILE) and checks value by value: the config's own
 * `settings` block with `server` (renderServerSettings, from the config's own
 * words) merged into it section by section, so a setting the config adds
 * beside a derived one (`server.gateway.limits` beside the gateway's bind)
 * stays, and so does every other setting the config writes, such as the
 * panel's `panel.preset`. Core reads a setting written nested or with dots;
 * the `server` and `panel` sections are written here nested, whichever way
 * the config spelled them, so each value is in the file once. The config may
 * not set a server value the package derives, and a `server.profile` it writes
 * is the one its mode runs (checkSettingsRules), so nothing is written twice
 * with two values.
 */
export function renderSettingsFile(config: CloudConfig, server: Record<string, unknown>): string {
  const settings = merged(nestedSections(config.settings ?? {}), { server });
  return `${JSON.stringify({ $schema: "https://getfluxiq.com/schemas/fluxiq.settings.json", version: 1, settings }, null, 2)}\n`;
}

/** The config's settings as written, but with every `server` and `panel` value moved to its nested place. */
function nestedSections(own: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(own)) {
    const section = name.split(".")[0] ?? name;
    if (!PATH_SECTIONS.includes(section)) {
      result[name] = value;
      continue;
    }
    for (const { path, value: leaf } of writtenSettings({ [name]: value })) place(result, path.split("."), leaf);
  }
  return result;
}

function place(target: Record<string, unknown>, path: readonly string[], value: unknown): void {
  const [head, ...rest] = path;
  if (head === undefined) return;
  if (rest.length === 0) {
    target[head] = value;
    return;
  }
  const inner = target[head];
  const next = isObject(inner) ? inner : {};
  target[head] = next;
  place(next, rest, value);
}

function merged(own: Record<string, unknown>, derived: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...own };
  for (const [name, value] of Object.entries(derived)) {
    if (value === undefined) continue;
    const mine = result[name];
    result[name] = isObject(mine) && isObject(value) ? merged(mine, value) : value;
  }
  return result;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
