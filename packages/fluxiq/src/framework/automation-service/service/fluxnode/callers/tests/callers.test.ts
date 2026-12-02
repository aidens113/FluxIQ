// Who a FluxNode call acts as (t1114 I-2): the owner sees every run, a person only their own; a person's keys
// and model calls are theirs.
import { describe, expect, it } from "vitest";
import type { FluxNodeCaller } from "../../fluxnode-service.ts";
import { fluxNodeCallerOwnsRun, fluxNodeKeySlot, fluxNodeModelCaller, fluxNodeRunOwner } from "../index.ts";

const OWNER: FluxNodeCaller = { principal: "owner", policy: "FluxNodeRunner", via: "open_mode" };
const ANA: FluxNodeCaller = { principal: "person", policy: "FluxNodeRunner", via: "panel_session", actorUserId: "user.ana", actorSessionId: "session.ana" };
const BO: FluxNodeCaller = { principal: "person", policy: "FluxNodeRunner", via: "paired_client", actorUserId: "user.bo", actorSessionId: "client-gateway:bo" };

describe("FluxNode callers", () => {
  it("a run is the owner's or the person's who started it, named by user id only", () => {
    expect(fluxNodeRunOwner(OWNER)).toEqual({ principal: "owner" });
    expect(fluxNodeRunOwner(ANA)).toEqual({ principal: "person", actorUserId: "user.ana" });
  });

  it("the owner sees every run; a person only their own", () => {
    const anas = fluxNodeRunOwner(ANA);
    expect(fluxNodeCallerOwnsRun(OWNER, anas)).toBe(true);
    expect(fluxNodeCallerOwnsRun(OWNER, { principal: "owner" })).toBe(true);
    expect(fluxNodeCallerOwnsRun(ANA, anas)).toBe(true);
    expect(fluxNodeCallerOwnsRun(BO, anas)).toBe(false);
    expect(fluxNodeCallerOwnsRun(ANA, { principal: "owner" })).toBe(false);
  });

  it("each person's idempotency keys are their own, and the owner's are as they were", () => {
    expect(fluxNodeKeySlot({ principal: "owner" }, "k1")).toBe("k1");
    expect(fluxNodeKeySlot(fluxNodeRunOwner(ANA), "k1")).not.toBe(fluxNodeKeySlot(fluxNodeRunOwner(BO), "k1"));
    expect(fluxNodeKeySlot(fluxNodeRunOwner(ANA), "k1")).not.toBe("k1");
  });

  it("a person's model calls are paid by their own session; the owner's by the service's caller", () => {
    const service = { actorUserId: "fluxnode.owner", actorSessionId: "fluxnode.open-mode" };
    expect(fluxNodeModelCaller(OWNER, service)).toBe(service);
    expect(fluxNodeModelCaller(BO, service)).toEqual({ actorUserId: "user.bo", actorSessionId: "client-gateway:bo" });
  });
});
