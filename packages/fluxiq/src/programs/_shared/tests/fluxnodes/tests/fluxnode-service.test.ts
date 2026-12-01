// The runtime's one FluxNode service (t1114 B5): what the panel's FluxNode API mount serves, the one the chat's work is
// bound to (I-10), and closed with the runtime.

import { describe, expect, it } from "vitest";
import { createGlobalProgramRuntime } from "../../../runtime.ts";

describe("the runtime's FluxNode service", () => {
  it("has one FluxNode service, the one the chat's work runs through, and stops taking runs once the runtime is detached", async () => {
    const runtime = createGlobalProgramRuntime();
    const ana = { userId: "user.ana", sessionId: "session-ana" };
    expect(await runtime.fluxNodes.get({ principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session-ana" }, "fnr-none")).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });
    // Bound, the chat's port reaches the same service: a run no one started is no run, not "no FluxNode service".
    expect(await runtime.automationStudio.conversations.fluxNodesFor(ana).get("fnr-none")).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });
    runtime.detach();
    await runtime.settled();
    expect(await runtime.fluxNodes.start({ principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session-ana" }, { name: "notes.today" })).toMatchObject({ ok: false });
  });
});
