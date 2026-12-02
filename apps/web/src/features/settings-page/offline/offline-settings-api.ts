// The panel's own route for the two offline settings (`/api/panel/offline-settings`). It is the panel's
// configuration door, not the FluxNode API, so the panel reaches it directly.

export type OfflineSettingValue = boolean | null;
export type OfflineSettingPair = { recordings: OfflineSettingValue; offlineEngine: OfflineSettingValue };
export type OfflineSettingsRead = { workspace: OfflineSettingPair; project?: OfflineSettingPair };
export type OfflineSettingsScope = { scope: "workspace" } | { scope: "project"; projectId: string };

export type OfflineSettingsApi = {
  read(projectId?: string): Promise<{ ok: true; settings: OfflineSettingsRead } | { ok: false; error: string }>;
  write(scope: OfflineSettingsScope, change: Partial<OfflineSettingPair>): Promise<{ ok: true } | { ok: false; error: string }>;
};

const ROUTE = "/api/panel/offline-settings";
const UNAVAILABLE = "The offline settings are not available right now.";

function pairOf(value: unknown): OfflineSettingPair | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { recordings, offlineEngine } = value as Record<string, unknown>;
  const read = (setting: unknown): OfflineSettingValue => (typeof setting === "boolean" ? setting : null);
  return { recordings: read(recordings), offlineEngine: read(offlineEngine) };
}

async function failure(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim() !== "") return body.error;
  } catch {
    /* best-effort: a body that is not words leaves the plain sentence below */
  }
  return UNAVAILABLE;
}

/** The api over the panel's own origin; `fetchImpl` is for tests. */
export function createPanelOfflineSettingsApi(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): OfflineSettingsApi {
  return {
    async read(projectId) {
      try {
        const url = projectId === undefined ? ROUTE : `${ROUTE}?projectId=${encodeURIComponent(projectId)}`;
        const response = await fetchImpl(url, { cache: "no-store" });
        if (!response.ok) return { ok: false, error: await failure(response) };
        const body = (await response.json()) as { workspace?: unknown; project?: unknown };
        const workspace = pairOf(body.workspace);
        if (!workspace) return { ok: false, error: UNAVAILABLE };
        const project = pairOf(body.project);
        return { ok: true, settings: { workspace, ...(project ? { project } : {}) } };
      } catch {
        return { ok: false, error: UNAVAILABLE };
      }
    },
    async write(scope, change) {
      try {
        const response = await fetchImpl(ROUTE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...scope, ...change }) });
        return response.ok ? { ok: true } : { ok: false, error: await failure(response) };
      } catch {
        return { ok: false, error: UNAVAILABLE };
      }
    }
  };
}
