// Core's declaration read off the wire: all or nothing, so an entry out of
// shape never becomes an id forgotten while Core may still ask about it.

import { describe, expect, it } from "vitest";
import { clientGatewayReadDeclaration } from "../index.ts";

describe("clientGatewayReadDeclaration", () => {
  it("reads the declaring session and every command with the session it was sent on", () => {
    expect(clientGatewayReadDeclaration({ sessionId: "wire.2", commands: [{ commandId: "cmd-a", sessionId: "wire.1", extra: 1 }] })).toEqual({
      sessionId: "wire.2",
      commands: [{ commandId: "cmd-a", sessionId: "wire.1" }]
    });
    expect(clientGatewayReadDeclaration({ sessionId: "wire.2", commands: [] })).toEqual({ sessionId: "wire.2", commands: [] });
  });

  it("is no declaration at all when any part is out of shape", () => {
    expect(clientGatewayReadDeclaration(undefined)).toBeUndefined();
    expect(clientGatewayReadDeclaration({ commands: [] })).toBeUndefined();
    expect(clientGatewayReadDeclaration({ sessionId: "wire.2" })).toBeUndefined();
    expect(clientGatewayReadDeclaration({ sessionId: "wire.2", commands: [{ commandId: "cmd-a", sessionId: "wire.1" }, { commandId: "cmd-b" }] })).toBeUndefined();
    expect(clientGatewayReadDeclaration({ sessionId: "wire.2", commands: [null] })).toBeUndefined();
  });
});
