// The FluxNode service's caller for a person the server authenticated (t1114 I-2): each credential is carried as
// the channel it came through, an API key as `api_key`, and never without the authenticated user and session.
import { describe, expect, it } from "vitest";
import { fluxNodePersonCaller } from "../index.ts";

describe("fluxNodePersonCaller", () => {
  it("carries each credential as its own channel", () => {
    expect(fluxNodePersonCaller("panel-session", "user.ana", "session-ana")).toEqual({ principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session-ana" });
    expect(fluxNodePersonCaller("paired-client", "user.ana", "client-gateway:g1").via).toBe("paired_client");
    expect(fluxNodePersonCaller("api-key", "user.ana", "api-key:key-ana")).toEqual({ principal: "person", policy: "FluxNodeRunner", via: "api_key", actorUserId: "user.ana", actorSessionId: "api-key:key-ana" });
  });

  it("refuses a caller with no authenticated user or session", () => {
    expect(() => fluxNodePersonCaller("api-key", "", "api-key:key-ana")).toThrow(TypeError);
    expect(() => fluxNodePersonCaller("api-key", "user.ana", "")).toThrow(TypeError);
  });
});
