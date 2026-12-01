type Value = boolean | null;
type Values = { recordings?: Value; offlineEngine?: Value };

/** A change to the panel's offline settings, read from an untrusted body. */
export type OfflineSettingsChange = { scope: { kind: "workspace" } | { kind: "project"; projectId: string }; values: Values };

const SETTINGS = ["recordings", "offlineEngine"] as const;

/**
 * Reads `{scope: "workspace", recordings?, offlineEngine?}` or `{scope: "project",
 * projectId, recordings?, offlineEngine?}`: each setting `true`, `false` or `null`, at least
 * one named, nothing else in the body. Anything else is refused in words, never guessed.
 */
export function readOfflineSettingsChange(body: unknown): { ok: true; value: OfflineSettingsChange } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send the settings as a JSON object." };
  const record = body as Record<string, unknown>;
  const allowed = new Set<string>(["scope", ...SETTINGS, ...(record.scope === "project" ? ["projectId"] : [])]);
  const unknown = Object.keys(record).find((key) => !allowed.has(key));
  if (unknown !== undefined) return { ok: false, error: `"${unknown}" is not an offline setting.` };
  const values: Values = {};
  for (const setting of SETTINGS) {
    if (!(setting in record)) continue;
    const value = record[setting];
    if (value !== true && value !== false && value !== null) return { ok: false, error: `${setting} is on (true), off (false), or left to the layers below (null).` };
    values[setting] = value;
  }
  if (Object.keys(values).length === 0) return { ok: false, error: "Name recordings or offlineEngine." };
  if (record.scope === "workspace") return { ok: true, value: { scope: { kind: "workspace" }, values } };
  if (record.scope !== "project") return { ok: false, error: "scope is \"workspace\" or \"project\"." };
  const projectId = typeof record.projectId === "string" ? record.projectId.trim() : "";
  if (projectId === "" || projectId.length > 256) return { ok: false, error: "A project's settings need its projectId." };
  return { ok: true, value: { scope: { kind: "project", projectId }, values } };
}
