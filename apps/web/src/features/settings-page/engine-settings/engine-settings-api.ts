import type { EngineSettingItem, EngineSettingsApi, EngineSettingsRead } from "./types";

const ROUTE = "/api/panel/settings";
const UNAVAILABLE = "Engine settings are not available right now.";

function readResponse(body: unknown): EngineSettingsRead | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.items) || !isRecord(record.workspace)) return undefined;
  return {
    ...(typeof record.projectId === "string" ? { projectId: record.projectId } : {}),
    ...(typeof record.serverFile === "string" ? { serverFile: record.serverFile } : {}),
    canReadAccess: record.canReadAccess === true,
    items: record.items as EngineSettingItem[],
    workspace: record.workspace,
    ...(isRecord(record.project) ? { project: record.project } : {})
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function failure(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim() !== "") return body.error;
  } catch {
    /* best-effort: fall back to plain unavailable message */
  }
  return UNAVAILABLE;
}

/** Panel client for `GET` and `PUT /api/panel/settings`; `fetchImpl` is for tests. */
export function createPanelEngineSettingsApi(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): EngineSettingsApi {
  return {
    async read(projectId) {
      try {
        const url = projectId === undefined ? ROUTE : `${ROUTE}?projectId=${encodeURIComponent(projectId)}`;
        const response = await fetchImpl(url, { cache: "no-store" });
        if (!response.ok) return { ok: false, error: await failure(response) };
        const settings = readResponse(await response.json());
        return settings ? { ok: true, settings } : { ok: false, error: UNAVAILABLE };
      } catch {
        return { ok: false, error: UNAVAILABLE };
      }
    },
    async write(scope, values) {
      try {
        const response = await fetchImpl(ROUTE, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...scope, values })
        });
        if (!response.ok) return { ok: false, error: await failure(response) };
        const settings = readResponse(await response.json());
        return settings ? { ok: true, settings } : { ok: false, error: UNAVAILABLE };
      } catch {
        return { ok: false, error: UNAVAILABLE };
      }
    }
  };
}
