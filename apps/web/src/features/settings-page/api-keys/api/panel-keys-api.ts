// The panel's own key routes (`/api/keys`): list, register a public key, revoke. Each call is decided by
// the route's IAM action (`iam:ListApiKeys`, `iam:EnrollApiKey`, `iam:RevokeApiKey`) for the signed-in
// person's own keys in their workspace. The server keeps only public keys, so nothing here is a secret.

import { apiKeyProblem } from "./key-problem";

/** One API key as the screen shows it. Only these four fields are kept from the route's answer. */
export type ApiKeyRow = { keyId: string; createdAtMs: number; lastUsedAtMs: number | null; revokedAtMs: number | null };

export type ApiKeysApi = {
  list(): Promise<{ ok: true; keys: ApiKeyRow[] } | { ok: false; error: string; forbidden: boolean }>;
  /** `publicKey`: the base64url SPKI DER of an Ed25519 public key. Private key material is never sent. */
  register(publicKey: string): Promise<{ ok: true; keyId: string } | { ok: false; error: string }>;
  revoke(keyId: string): Promise<{ ok: true } | { ok: false; error: string }>;
};

const ROUTE = "/api/keys";
/** The code for an answer that named none (not JSON, or no `error`); `apiKeyProblem` then reads the status. */
const UNNAMED = "key.unnamed";

function rowOf(value: unknown): ApiKeyRow | null {
  if (!value || typeof value !== "object") return null;
  const { keyId, createdAtMs, lastUsedAtMs, revokedAtMs } = value as Record<string, unknown>;
  if (typeof keyId !== "string" || keyId === "" || typeof createdAtMs !== "number") return null;
  const time = (ms: unknown) => (typeof ms === "number" ? ms : null);
  return { keyId, createdAtMs, lastUsedAtMs: time(lastUsedAtMs), revokedAtMs: time(revokedAtMs) };
}

async function codeOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : UNNAMED;
  } catch {
    // A body that is not JSON names no code; the status alone picks the sentence.
    return UNNAMED;
  }
}

/** The api over the panel's own origin; `fetchImpl` is for tests. */
export function createPanelApiKeysApi(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): ApiKeysApi {
  const send = (method: "POST" | "DELETE", body: unknown) =>
    fetchImpl(ROUTE, { method, cache: "no-store", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return {
    async list() {
      try {
        const response = await fetchImpl(ROUTE, { cache: "no-store", credentials: "same-origin" });
        if (!response.ok) return { ok: false, error: apiKeyProblem(response.status, await codeOf(response)), forbidden: response.status === 403 };
        const body = (await response.json()) as { keys?: unknown };
        const keys = Array.isArray(body.keys) ? body.keys.map(rowOf).filter((row): row is ApiKeyRow => row !== null) : [];
        return { ok: true, keys };
      } catch {
        return { ok: false, error: apiKeyProblem(0, UNNAMED), forbidden: false };
      }
    },
    async register(publicKey) {
      try {
        const response = await send("POST", { publicKey });
        if (!response.ok) return { ok: false, error: apiKeyProblem(response.status, await codeOf(response)) };
        const body = (await response.json()) as { key?: unknown };
        const row = rowOf(body.key);
        return row ? { ok: true, keyId: row.keyId } : { ok: false, error: apiKeyProblem(0, UNNAMED) };
      } catch {
        return { ok: false, error: apiKeyProblem(0, UNNAMED) };
      }
    },
    async revoke(keyId) {
      try {
        const response = await send("DELETE", { keyId });
        return response.ok ? { ok: true } : { ok: false, error: apiKeyProblem(response.status, await codeOf(response)) };
      } catch {
        return { ok: false, error: apiKeyProblem(0, UNNAMED) };
      }
    }
  };
}
