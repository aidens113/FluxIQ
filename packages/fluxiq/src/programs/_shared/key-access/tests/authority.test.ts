import { describe, expect, it, vi } from "vitest";
import { KeySessionError } from "../../../../platform/keys/index.ts";
import { localSecretKeyUseAuthority } from "../authority.ts";

function fixture() {
  const state = { active: true, enabled: true, signedIn: false, permitted: true, offered: false, chosen: false };
  const authorize = vi.fn(async () => ({ allowed: state.permitted }));
  const authority = localSecretKeyUseAuthority({
    identity: {
      validateSession: async () => state.signedIn ? { user: { id: "owner" }, session: { expiresAtMs: Date.now() + 60_000 }, role: { id: "role", permissions: ["programs.write"] } } : null,
      snapshot: async () => ({ users: [{ id: "owner", enabled: state.enabled, roleId: "role" }], roles: [{ id: "role", permissions: ["programs.write", "secrets.manage"] }] })
    },
    gateway: { vouchesForClient: async (id: string, user: string) => id === "client" && user === "owner" && state.active },
    keys: { modelKeys: { resolveAssistant: async () => ({ ok: true, keyId: "key", ownerId: "other-owner", offeredByHolder: state.offered, chosenForWorkspace: state.chosen }) } },
    api: { authorize }
  } as unknown as Parameters<typeof localSecretKeyUseAuthority>[0]);
  const key = { id: "key", createdBy: "owner" } as Parameters<typeof authority>[0]["key"];
  const principal = { kind: "client" as const, userId: "owner", trustedClientId: "client" };
  return { state, authority, key, principal, authorize };
}

describe("independent client key authority", () => {
  it("allows a current client after the approving panel session ended", async () => {
    const f = fixture();
    expect(await f.authority({ principal: f.principal, key: f.key })).toMatchObject({ ownerUserId: "owner" });
    expect(f.authorize).toHaveBeenCalledWith(expect.objectContaining({ action: "secrets:UseKey", actor: expect.objectContaining({ channel: "paired-client", permissions: ["programs.write"] }) }));
  });
  it.each(["active", "enabled", "permitted"] as const)("refuses loss of %s independently of stored ciphertext", async (field) => {
    const f = fixture();
    f.state[field] = false;
    expect(await f.authority({ principal: f.principal, key: f.key })).toBeNull();
  });
  it("requires both workspace selection and the actual owner's offer", async () => {
    const f = fixture();
    f.key.createdBy = "other-owner";
    const principal = { ...f.principal, purpose: "workspace-assistant" as const };
    expect(await f.authority({ principal, key: f.key })).toBeNull();
    f.state.chosen = true;
    expect(await f.authority({ principal, key: f.key })).toBeNull();
    f.state.offered = true;
    expect(await f.authority({ principal: f.principal, key: f.key })).toBeNull();
    expect(await f.authority({ principal, key: f.key })).toMatchObject({ ownerUserId: "other-owner" });
  });
  it("does not turn an ownerless record into universal authenticated access", async () => {
    const f = fixture();
    delete f.key.createdBy;
    expect(await f.authority({ principal: f.principal, key: f.key })).toBeNull();
  });
});

// The standing result-check grant went with the unattended run that spent it (t1114 B16): no grant can be stored or
// redeemed, so a `standing` principal pays nothing, whoever's key and whatever the workspace offers.
describe("a standing principal", () => {
  const standing = { kind: "standing" as const, userId: "owner", authorizationId: "grant.one", projectId: "project.one", flowId: "flow.one", purpose: "loop_verification" as const };

  it("is refused for the person's own key and for the workspace's lent key, and asks IAM nothing", async () => {
    const f = fixture();
    expect(await f.authority({ principal: standing, key: f.key })).toBeNull();
    f.key.createdBy = "other-owner";
    f.state.chosen = true;
    f.state.offered = true;
    expect(await f.authority({ principal: standing, key: f.key })).toBeNull();
    expect(f.authorize).not.toHaveBeenCalled();
  });
});

describe("a person acting through an API key's session", () => {
  const KEY_SESSION = { kind: "key-session" as const, userId: "owner", keyId: "fxk_ABCDEFGHIJKLMNOPQRSTUVWXYZ", sessionRef: "a".repeat(64) };

  /** The fixture's authority, with the host's key sessions behind it: what they prove, and whether they can answer. */
  function withKeySessions(options: { configured?: boolean; resolver?: boolean } = {}) {
    const state = { refused: false, unreachable: false, workspaceId: "workspace-main", userId: "owner", keyId: KEY_SESSION.keyId, enabled: true };
    const validateSession = vi.fn(async (reference: { keyId: string; sessionRef: string }) => {
      if (state.unreachable) throw new Error("key store unavailable");
      if (state.refused || reference.sessionRef !== KEY_SESSION.sessionRef) throw new KeySessionError("key.unauthorized");
      return { principal: { type: "user" as const, id: state.userId, workspaceId: state.workspaceId, frn: `frn:fluxiq:iam:${state.workspaceId}:user/${state.userId}` }, keyId: state.keyId, createdAtMs: 1, expiresAtMs: Date.now() + 60_000 };
    });
    const authorize = vi.fn(async () => ({ allowed: true }));
    const resolvePrincipal = vi.fn(async () => null);
    const people = { snapshot: async () => ({ users: [{ id: "owner", enabled: state.enabled, roleId: "role" }], roles: [{ id: "role", permissions: ["programs.write"] }] }) };
    const authority = localSecretKeyUseAuthority({
      // The runtime's own instance directory, which must not be where a key session's person is looked up.
      identity: { validateSession: async () => null, snapshot: async () => ({ users: [], roles: [] }) },
      gateway: { vouchesForClient: async () => false },
      keys: { modelKeys: { resolveAssistant: async () => ({ ok: false }) } },
      api: { authorize },
      ...(options.resolver ? { resolvePrincipal } : {}),
      ...(options.configured === false ? {} : { keySessions: { sessions: async () => ({ validateSession }), workspaceId: "workspace-main", people: async () => people } })
    } as unknown as Parameters<typeof localSecretKeyUseAuthority>[0]);
    const key = { id: "key", createdBy: "owner" } as Parameters<typeof authority>[0]["key"];
    return { state, authority, key, validateSession, authorize, resolvePrincipal };
  }

  it("pays with the person's own key once the host's key sessions prove the session, acting as their sign-in would", async () => {
    const f = withKeySessions();
    expect(await f.authority({ principal: KEY_SESSION, key: f.key })).toMatchObject({ ownerUserId: "owner" });
    expect(f.validateSession).toHaveBeenCalledWith({ keyId: KEY_SESSION.keyId, sessionRef: KEY_SESSION.sessionRef });
    expect(f.authorize).toHaveBeenCalledWith(expect.objectContaining({ action: "secrets:UseKey", resources: { kind: "key", keyId: "key" }, actor: { userId: "owner", sessionId: `key-session:${KEY_SESSION.keyId}`, roleId: "role", permissions: ["programs.write"] } }));
  });

  it("is proved by the key sessions even where a tenant resolves its other principals, which is never asked about one", async () => {
    const f = withKeySessions({ resolver: true });
    expect(await f.authority({ principal: KEY_SESSION, key: f.key })).toMatchObject({ ownerUserId: "owner" });
    expect(f.resolvePrincipal).not.toHaveBeenCalled();
  });

  it("pays nothing for a revoked or expired session, another person's, another key's or another workspace's, a disabled person, or another person's key", async () => {
    const refused = withKeySessions();
    refused.state.refused = true;
    expect(await refused.authority({ principal: KEY_SESSION, key: refused.key })).toBeNull();
    for (const change of [{ userId: "someone-else" }, { keyId: "fxk_ZZZZZZZZZZZZZZZZZZZZZZZZZZ" }, { workspaceId: "workspace-other" }, { enabled: false }] as const) {
      const f = withKeySessions();
      Object.assign(f.state, change);
      expect(await f.authority({ principal: KEY_SESSION, key: f.key }), JSON.stringify(change)).toBeNull();
    }
    const others = withKeySessions();
    others.key.createdBy = "other-owner";
    expect(await others.authority({ principal: KEY_SESSION, key: others.key })).toBeNull();
    expect(others.authorize).not.toHaveBeenCalled();
  });

  it("refuses every key session on a host that issues none, and fails the use when the key store cannot answer", async () => {
    const none = withKeySessions({ configured: false });
    expect(await none.authority({ principal: KEY_SESSION, key: none.key })).toBeNull();
    const down = withKeySessions();
    down.state.unreachable = true;
    await expect(down.authority({ principal: KEY_SESSION, key: down.key })).rejects.toThrow("key store unavailable");
  });
});
