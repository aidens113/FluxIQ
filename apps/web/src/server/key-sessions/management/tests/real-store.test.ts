// @fluxiq-test-group real-sql
// The key routes the Settings > API keys screen calls, over Core's real key service and a real SQLite key
// store: a list carries no key material beyond the registered public half, and no session token or digest;
// a person sees and revokes only their own keys in their own workspace, whoever else holds keys there or in
// another workspace.

import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createKeySessionService, createSQLiteKeyStore } from "fluxiq/platform";
import { keyManagementContext } from "../context";
import { getKeySessionService } from "../../service";
import { manageKeys } from "../handle";

vi.mock("../context", () => ({ keyManagementContext: vi.fn() }));
vi.mock("../../service", () => ({ getKeySessionService: vi.fn() }));
vi.mock("../../config", () => ({ keySessionConfig: () => ({ origin: "https://app.example.test", instanceId: "test" }) }));

const ORIGIN = "https://app.example.test";
const LISTED_FIELDS = ["createdAtMs", "keyId", "lastUsedAtMs", "publicKey", "revokedAtMs", "userId", "workspaceId"];

let directory: string;
let store: ReturnType<typeof createSQLiteKeyStore>;

function publicKeyText(): { publicKey: string; privatePem: string } {
  const pair = generateKeyPairSync("ed25519");
  return {
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
    privatePem: pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString()
  };
}

function as(userId: string, workspaceId: string) {
  vi.mocked(keyManagementContext).mockResolvedValue({ userId, workspaceId });
}

function call(method: "GET" | "POST" | "DELETE", payload?: unknown): Promise<Response> {
  return manageKeys(new Request(`${ORIGIN}/api/keys`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "sec-fetch-site": "same-origin" },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) })
  }));
}

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "fluxiq-api-keys-screen-"));
  store = createSQLiteKeyStore({ filePath: path.join(directory, "keys.sqlite") });
  const service = createKeySessionService({ store, origin: ORIGIN, instanceId: "test", eligible: async () => true });
  vi.mocked(getKeySessionService).mockResolvedValue(service);
});

afterEach(async () => {
  vi.resetAllMocks();
  await store.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("the API keys screen's routes over the real key store", () => {
  it("lists a person's keys with no private half, session token or digest in the answer", async () => {
    as("alice", "ws-one");
    const key = publicKeyText();
    const added = await call("POST", { publicKey: key.publicKey });
    expect(added.status).toBe(201);
    const listed = await call("GET");
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("no-store");
    const text = await listed.text();
    const body = JSON.parse(text) as { keys: Record<string, unknown>[] };
    expect(body.keys).toHaveLength(1);
    expect(Object.keys(body.keys[0] ?? {}).sort()).toEqual(LISTED_FIELDS);
    expect(body.keys[0]?.publicKey).toBe(key.publicKey);
    expect(text).not.toMatch(/PRIVATE|fxkey1|fxs1\.|token|digest|nonce/iu);
    expect(text).not.toContain(key.privatePem.split("\n")[1]);
  });

  it("shows and revokes only the person's own keys, never another person's or another workspace's", async () => {
    as("alice", "ws-one");
    const alices = (await (await call("POST", { publicKey: publicKeyText().publicKey })).json()) as { key: { keyId: string } };
    as("bob", "ws-one");
    const bobs = (await (await call("POST", { publicKey: publicKeyText().publicKey })).json()) as { key: { keyId: string } };
    as("alice", "ws-two");
    const otherWorkspace = (await (await call("POST", { publicKey: publicKeyText().publicKey })).json()) as { key: { keyId: string } };

    as("alice", "ws-one");
    const seen = ((await (await call("GET")).json()) as { keys: { keyId: string }[] }).keys.map((key) => key.keyId);
    expect(seen).toEqual([alices.key.keyId]);
    expect((await call("DELETE", { keyId: bobs.key.keyId })).status).toBe(404);
    expect((await call("DELETE", { keyId: otherWorkspace.key.keyId })).status).toBe(404);
    expect((await store.getKey(bobs.key.keyId))?.revokedAtMs).toBeNull();
    expect((await store.getKey(otherWorkspace.key.keyId))?.revokedAtMs).toBeNull();

    expect((await call("DELETE", { keyId: alices.key.keyId })).status).toBe(200);
    const after = ((await (await call("GET")).json()) as { keys: { keyId: string; revokedAtMs: number | null }[] }).keys;
    expect(after).toHaveLength(1);
    expect(after[0]?.revokedAtMs).toEqual(expect.any(Number));
  });

  it("refuses to register private key text, whichever form it comes in", async () => {
    as("alice", "ws-one");
    const key = publicKeyText();
    expect((await call("POST", { publicKey: key.privatePem })).status).toBe(400);
    expect((await call("POST", { privateKey: key.privatePem })).status).toBe(400);
    expect(((await (await call("GET")).json()) as { keys: unknown[] }).keys).toEqual([]);
  });
});
