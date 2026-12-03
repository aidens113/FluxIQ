// The screen's client for `/api/keys`: what it sends, what it keeps from an answer, and the words for a refusal.

import { describe, expect, it } from "vitest";
import { createPanelApiKeysApi } from "../panel-keys-api";

type Sent = { url: string; init: RequestInit | undefined };

function fakeFetch(answer: Response | (() => Response)) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), init });
    return typeof answer === "function" ? answer() : answer;
  }) as typeof fetch;
  return { fetchImpl, sent };
}

describe("the API keys client", () => {
  it("keeps only the id and the three times from each listed key, whatever else the route sends", async () => {
    const { fetchImpl, sent } = fakeFetch(Response.json({
      keys: [
        { keyId: "fxk_a", publicKey: "MCowBQYDK2VwAyEA", userId: "alice", workspaceId: "ws", createdAtMs: 1, lastUsedAtMs: null, revokedAtMs: null, secret: "never-kept" },
        { keyId: "", createdAtMs: 2 },
        { publicKey: "no id" }
      ]
    }));
    const listed = await createPanelApiKeysApi(fetchImpl).list();
    expect(listed).toEqual({ ok: true, keys: [{ keyId: "fxk_a", createdAtMs: 1, lastUsedAtMs: null, revokedAtMs: null }] });
    expect(sent[0]?.url).toBe("/api/keys");
    expect(sent[0]?.init?.cache).toBe("no-store");
  });

  it("registers by sending the public key alone, and revokes by sending the key id alone", async () => {
    const { fetchImpl, sent } = fakeFetch(() => Response.json({ key: { keyId: "fxk_new", createdAtMs: 5, lastUsedAtMs: null, revokedAtMs: null } }, { status: 201 }));
    const api = createPanelApiKeysApi(fetchImpl);
    expect(await api.register("PUBLIC")).toEqual({ ok: true, keyId: "fxk_new" });
    expect(await api.revoke("fxk_new")).toEqual({ ok: true });
    expect(sent.map((call) => [call.init?.method, JSON.parse(String(call.init?.body))])).toEqual([["POST", { publicKey: "PUBLIC" }], ["DELETE", { keyId: "fxk_new" }]]);
    expect(sent.every((call) => call.url === "/api/keys")).toBe(true);
  });

  it("says a refusal in plain words and marks an IAM denial of the list as forbidden", async () => {
    const denied = await createPanelApiKeysApi(fakeFetch(Response.json({ error: "key.forbidden" }, { status: 403 })).fetchImpl).list();
    expect(denied).toEqual({ ok: false, forbidden: true, error: expect.stringContaining("does not let you manage API keys") });
    const unknown = await createPanelApiKeysApi(fakeFetch(Response.json({ error: "key.unknown" }, { status: 404 })).fetchImpl).revoke("fxk_x");
    expect(unknown).toEqual({ ok: false, error: expect.stringContaining("not one of yours") });
    const bad = await createPanelApiKeysApi(fakeFetch(Response.json({ error: "key.bad_enrollment" }, { status: 400 })).fetchImpl).register("x");
    expect(bad).toEqual({ ok: false, error: expect.stringContaining("could not add that key") });
    const down = await createPanelApiKeysApi((async () => { throw new Error("offline"); }) as typeof fetch).list();
    expect(down).toEqual({ ok: false, forbidden: false, error: expect.stringContaining("not available right now") });
  });
});
