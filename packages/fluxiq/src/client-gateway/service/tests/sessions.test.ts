import { describe, expect, it } from "vitest";
import type { ClientGatewayTrustedClient } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayPeer } from "../security/index.ts";
import { ClientGatewaySessionRegistry } from "../sessions.ts";

// t707 C3: a session whose socket is gone must never take a command, even if
// something left it marked `ready`; the command fails at once instead of
// waiting for an answer that cannot come.
describe("ClientGatewaySessionRegistry", () => {
  it("refuses a ready session whose socket has gone", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const session = registry.create({ hello: { clientId: "extension.orphan", clientType: "extension" } });
    session.status = "ready";
    session.trustedClientId = "trusted.orphan";
    session.disconnectedAt = 900;

    expect(() => registry.requireReady(session.sessionId)).toThrow(/disconnected/i);
    expect(registry.findReadyByTrustedClient("trusted.orphan")).toBeUndefined();
    // Still listed for revoking or replacing, which marks it disconnected.
    expect(registry.listReadyByTrustedClient("trusted.orphan")).toEqual([session]);
  });

  it("still returns a live ready session", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const session = registry.create({ hello: { clientId: "extension.live", clientType: "extension" } });
    session.status = "ready";
    session.trustedClientId = "trusted.live";

    expect(registry.requireReady(session.sessionId)).toBe(session);
    expect(registry.findReadyByTrustedClient("trusted.live")).toBe(session);
  });
});

// t802 W2b: the peer the transport read is kept on the internal record only.
describe("ClientGatewaySessionRegistry peer", () => {
  it("stores a copy of the peer and keeps it out of the public session", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const peer: ClientGatewayPeer = { address: "203.0.113.45", prefix: "203.0.113.0/24", source: "forwarded" };
    const session = registry.create({ peer });
    peer.address = "198.51.100.1";

    expect(session.peer).toEqual({ address: "203.0.113.45", prefix: "203.0.113.0/24", source: "forwarded" });
    const view = registry.toPublic(session);
    expect(view).not.toHaveProperty("peer");
    expect(JSON.stringify(view)).not.toContain("203.0.113");
  });

  it("creates no peer field when none is given", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    expect(registry.create({})).not.toHaveProperty("peer");
  });
});

// An ended session is its client's while its trust holds and it has not come back; a dropped one still refuses as disconnected.
describe("ClientGatewaySessionRegistry ended-session ownership", () => {
  it("keeps every owned ended session however many, past the 1,000 it once kept in all", () => {
    let now = 1_000;
    const registry = new ClientGatewaySessionRegistry(() => now);
    const ids = Array.from({ length: 1_005 }, (_, index) => paired(registry, `client.${index}`, `trusted.${index}`).sessionId);
    for (const id of ids) {
      now += 1;
      end(registry, id, now);
    }
    // Unpaired peers come and go; none of them drops a session a client may still be heard on.
    for (let index = 0; index < 1_500; index += 1) end(registry, registry.create({}).sessionId, now);
    expect(ids.every((id) => registry.get(id) !== undefined)).toBe(true);
  });

  it("holds a fixed number of ended sessions nobody owns, the one ended first dropped first, however often an unpaired peer returns", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const gone: string[] = [];
    registry.onGone((sessionId) => gone.push(sessionId));
    const ids = Array.from({ length: 1_500 }, () => {
      const { sessionId } = registry.create({});
      end(registry, sessionId, 1_000);
      return sessionId;
    });
    expect(registry.list()).toHaveLength(1_000);
    expect(gone).toEqual(ids.slice(0, 500));
    expect(() => registry.require(ids[0]!)).toThrow("Client session is disconnected.");
  });

  it("holds one client's reconnects without growing: past 10,000 dropped ids the oldest is forgotten, and every one is still refused", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const ids: string[] = [];
    // 1,000 are kept to be read and one is owned, so 10,050 ids are dropped.
    for (let index = 0; index < 11_051; index += 1) {
      const session = paired(registry, "client.a", "trusted.a");
      ids.push(session.sessionId);
      end(registry, session.sessionId, 1_000);
    }
    expect(registry.list()).toHaveLength(1_001);
    expect(registry.get(ids.at(-1)!)).toBeDefined();
    const refusals = ids.map((id) => refusal(registry, id));
    expect(refusals).not.toContain("accepted");
    expect(refusals.slice(0, 50)).toEqual(ids.slice(0, 50).map((id) => `Unknown client gateway session: ${id}`));
    expect(refusals.slice(50).every((message) => message === "Client session is disconnected.")).toBe(true);
  });

  it("is a client's no longer once the client is ready again on a newer session, and another client's stays its own", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const first = paired(registry, "client.a", "trusted.a");
    const other = paired(registry, "client.b", "trusted.b");
    end(registry, first.sessionId, 1_000);
    end(registry, other.sessionId, 1_000);
    const back = paired(registry, "client.a", "trusted.a");
    for (let index = 0; index < 1_000; index += 1) end(registry, registry.create({}).sessionId, 1_000);
    expect(registry.get(first.sessionId)).toBeUndefined();
    expect(registry.get(other.sessionId)).toBeDefined();
    expect(() => registry.require(first.sessionId)).toThrow("Client session is disconnected.");
    expect(() => registry.requireReady(first.sessionId)).toThrow("Client session is disconnected.");
    expect(registry.requireReady(back.sessionId)).toBe(back);
  });

  it("is a client's no longer once its trust does not hold, however the trust ended", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const held = new Set(["trusted.a", "trusted.b"]);
    registry.setTrustHeld((trustedClientId) => held.has(trustedClientId));
    const first = paired(registry, "client.a", "trusted.a");
    const other = paired(registry, "client.b", "trusted.b");
    end(registry, first.sessionId, 1_000);
    end(registry, other.sessionId, 1_000);
    held.delete("trusted.a");
    for (let index = 0; index < 1_001; index += 1) end(registry, registry.create({}).sessionId, 1_000);
    expect(registry.get(other.sessionId)).toBeDefined();
    expect(registry.get(first.sessionId)).toBeUndefined();
    expect(registry.list()).toHaveLength(1_001);
    expect(() => registry.requireReady(first.sessionId)).toThrow("Client session is disconnected.");
  });

  it("still answers that a scoped session was scoped, and refuses it as disconnected, once it was dropped", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    const scoped = registry.create({ hello: { clientId: "client.scoped", clientType: "custom" } });
    scoped.status = "ready";
    scoped.channelScope = "scope.a";
    const live = registry.create({});
    end(registry, scoped.sessionId, 1_000);
    for (let index = 0; index < 1_000; index += 1) end(registry, registry.create({}).sessionId, 1_000);
    expect(registry.get(scoped.sessionId)).toBeUndefined();
    expect(registry.isScoped(scoped.sessionId)).toBe(true);
    expect(registry.isScoped(live.sessionId)).toBe(false);
    expect(registry.isScoped("never-known")).toBe(false);
    expect(() => registry.require(scoped.sessionId)).toThrow("Client session is disconnected.");
  });

  it("never drops a live session, however many there are", () => {
    const registry = new ClientGatewaySessionRegistry(() => 1_000);
    for (let index = 0; index < 1_500; index += 1) registry.create({});
    expect(registry.list()).toHaveLength(1_500);
  });

  it("drops ended sessions older than `maxAgeMs` when one is set, owned or not", () => {
    let now = 1_000;
    const registry = new ClientGatewaySessionRegistry(() => now, { maxAgeMs: 60_000 });
    const old = paired(registry, "client.old", "trusted.old").sessionId;
    const unpaired = registry.create({}).sessionId;
    const recent = paired(registry, "client.recent", "trusted.recent").sessionId;
    end(registry, old, now);
    end(registry, unpaired, now);
    now += 30_000;
    end(registry, recent, now);
    now += 30_001;

    expect(registry.list().map((session) => session.sessionId)).toEqual([recent]);
    expect(() => registry.require(old)).toThrow("Client session is disconnected.");
  });

  it("keeps old owned ended sessions by default", () => {
    let now = 1_000;
    const registry = new ClientGatewaySessionRegistry(() => now);
    const id = paired(registry, "client.a", "trusted.a").sessionId;
    end(registry, id, now);
    now += 365 * 24 * 60 * 60_000;
    expect(registry.list().map((session) => session.sessionId)).toEqual([id]);
  });

  it("counts sessions per paired client across pairing, disconnect and drop, whatever client id they say", () => {
    let now = 1_000;
    const registry = new ClientGatewaySessionRegistry(() => now, { maxAgeMs: 10 });
    const gone: Array<[string, string]> = [];
    registry.onGone((sessionId, client) => gone.push([sessionId, client]));
    // Every session says the same client id; only the trust it is paired to tells clients apart.
    const pairedAs = (trustedClientId: string) => {
      const session = registry.create({ hello: { clientId: "client.same", clientType: "extension" } });
      expect(registry.hasClient(`session:${session.sessionId}`), "unpaired, it is known as itself").toBe(true);
      registry.attachTrustedClient(session, trustedClient(trustedClientId));
      expect(registry.hasClient(`session:${session.sessionId}`)).toBe(false);
      return session;
    };
    const first = pairedAs("a");
    const second = pairedAs("a");
    pairedAs("b");
    expect(registry.hasClient("paired:a")).toBe(true);
    expect(registry.hasClient("paired:b")).toBe(true);
    expect(registry.hasClient("client.same"), "a client id the client says counts for nothing").toBe(false);

    end(registry, first.sessionId, now);
    expect(registry.hasClient("paired:a"), "an ended session still counts while kept").toBe(true);
    now += 5;
    end(registry, second.sessionId, now);
    now += 5;
    registry.list();
    expect(gone).toEqual([[first.sessionId, "paired:a"]]);
    expect(registry.hasClient("paired:a"), "its other session is still kept").toBe(true);
    now += 5;
    registry.list();
    expect(gone[1]).toEqual([second.sessionId, "paired:a"]);
    expect(registry.hasClient("paired:a")).toBe(false);
    expect(registry.hasClient("paired:b")).toBe(true);
  });

  it("refuses an invalid retention", () => {
    expect(() => new ClientGatewaySessionRegistry(() => 1, { maxAgeMs: -1 })).toThrow(/session_retention_invalid/);
  });
});

/** A trusted client record as far as `attachTrustedClient` reads one. */
function trustedClient(trustedClientId: string): ClientGatewayTrustedClient {
  return { trustedClientId, approvedByUserId: "user.operator", approvedAt: 1 } as unknown as ClientGatewayTrustedClient;
}

/** A session of `clientId` paired as `trustedClientId`. */
function paired(registry: ClientGatewaySessionRegistry, clientId: string, trustedClientId: string): ReturnType<ClientGatewaySessionRegistry["create"]> {
  const session = registry.create({ hello: { clientId, clientType: "extension" } });
  registry.attachTrustedClient(session, trustedClient(trustedClientId));
  return session;
}

/** What `requireReady` refuses `sessionId` with. */
function refusal(registry: ClientGatewaySessionRegistry, sessionId: string): string {
  try {
    registry.requireReady(sessionId);
    return "accepted";
  } catch (error) {
    return (error as Error).message;
  }
}

/** Ends a session the way `ClientGatewayLifecycle.disconnect` does: a replaced record with `disconnectedAt`. */
function end(registry: ClientGatewaySessionRegistry, sessionId: string, at: number): void {
  const session = registry.require(sessionId);
  registry.replace(sessionId, { ...session, status: "disconnected", disconnectedAt: at, lastSeenAt: at });
}
