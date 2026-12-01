// The sessions a client holds in this process, and which of them a declaration
// on one session leaves alone.

import { describe, expect, it } from "vitest";
import { ClientGatewayHeldSessions } from "../held-sessions.ts";

describe("ClientGatewayHeldSessions", () => {
  it("opens a session once, and spares the sessions open when it became ready and every one ready since", () => {
    const held = new ClientGatewayHeldSessions();
    expect(held.ready("wire.1")).toBe(true);
    expect(held.ready("wire.1"), "already open").toBe(false);
    held.ready("wire.2");
    held.ready("wire.3");
    expect([...held.spared("wire.2")].sort()).toEqual(["wire.1", "wire.2", "wire.3"]);
    expect([...held.spared("wire.1")].sort(), "a session ready later is never before it").toEqual(["wire.1", "wire.2", "wire.3"]);
  });

  it("keeps sparing a session that ended after the declaring one became ready, and spares nothing from before it", () => {
    const held = new ClientGatewayHeldSessions();
    held.ready("wire.1");
    held.ended("wire.1");
    held.ready("wire.2");
    held.ready("wire.3");
    held.ended("wire.2");
    expect(held.isOpen("wire.2")).toBe(false);
    expect([...held.spared("wire.3")].sort()).toEqual(["wire.2", "wire.3"]);
  });

  it("for a session never seen ready, spares it and every session open now", () => {
    const held = new ClientGatewayHeldSessions();
    held.ready("wire.1");
    expect([...held.spared("wire.9")].sort()).toEqual(["wire.1", "wire.9"]);
  });
});
