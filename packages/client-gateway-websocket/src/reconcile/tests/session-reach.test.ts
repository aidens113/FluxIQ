// A client vouches that a command never reached it only as far back as its own
// records: for a command sent on a session its storage area recorded. An area
// the browser emptied on restart, or a new one, records no earlier session, so
// it never answers `not_seen` for a command sent before it; it answers
// `unknown`, with whether the act can be lasting, and Core never makes a
// lasting act again blindly.

import { describe, expect, it } from "vitest";
import { clientGatewayMemoryArea } from "../../storage-area/index.ts";
import { press, reconcileClient, succeeded } from "./client.ts";

/** Session storage as a browser has it: outlives the background worker, emptied when the browser closes. Older builds marked it as outliving the client. */
function browserSessionStorage() {
  return Object.assign(clientGatewayMemoryArea(), { durable: true });
}

describe("ClientGatewayCommandReconciliation reaches back only as far as its own records", () => {
  it("after a browser restart empties its storage, never answers not_seen for a lasting act sent on the earlier session", async () => {
    const before = reconcileClient(browserSessionStorage(), { legacyDurable: true });
    await before.reconciliation.sessionReady("wire.1");
    await before.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await before.reconciliation.settled(succeeded("cmd-press"));

    const after = reconcileClient(browserSessionStorage(), { legacyDurable: true });
    await after.reconciliation.sessionReady("wire.2");
    expect(await after.reconciliation.reconcile("cmd-press", { sessionId: "wire.1", actionType: "demo.press", parameters: {} })).toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
    expect(await after.reconciliation.reconcile("cmd-quiet", { sessionId: "wire.1" }), "an act Core does not name: unknown, lasting unknown").toEqual({ commandId: "cmd-quiet", state: "unknown" });
    expect(await after.reconciliation.answerRepeat("cmd-press"), "an unknown answer refuses nothing").toBeUndefined();
  });

  it("after a worker restart, answers not_seen for a command on a session its area recorded and holds no mark for", async () => {
    const area = clientGatewayMemoryArea();
    await reconcileClient(area).reconciliation.sessionReady("wire.1");
    const after = reconcileClient(area);
    expect(await after.reconciliation.reconcile("cmd-never", { sessionId: "wire.1" })).toEqual({ commandId: "cmd-never", state: "not_seen" });
  });

  it("records each session it holds in the same area as its marks, one key per session, and tags each mark with its session", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.begin({ ...press, sessionId: "wire.2" });
    expect(Object.keys(await area.get(null)).sort()).toEqual(["fluxiq.commandSeen.cmd-press", "fluxiq.inFlight.cmd-press", "fluxiq.sessionHeld.wire.1", "fluxiq.sessionHeld.wire.2"]);
    expect(await c.seen?.read("cmd-press")).toEqual({ at: 500, committing: true, sessionId: "wire.2" });
    expect((await c.store.read("cmd-press"))?.sessionId).toBe("wire.2");
  });

  it("vouches for nothing before its first recorded session, nor for a question that names no session", async () => {
    const c = reconcileClient(clientGatewayMemoryArea());
    expect(await c.reconciliation.reconcile("cmd-a", { sessionId: "wire.1", actionType: "demo.type" })).toEqual({ commandId: "cmd-a", state: "unknown", lasting: false });
    await c.reconciliation.sessionReady("wire.1");
    expect(await c.reconciliation.reconcile("cmd-b")).toEqual({ commandId: "cmd-b", state: "unknown" });
  });

  it("without a store of what it received, never answers not_seen", async () => {
    const c = reconcileClient(clientGatewayMemoryArea(), { seen: false });
    await c.reconciliation.sessionReady("wire.1");
    expect(await c.reconciliation.reconcile("cmd-a", { sessionId: "wire.1" })).toEqual({ commandId: "cmd-a", state: "unknown" });
  });

  it("stops vouching for a session once a command on it could not be recorded, now and after a worker restart", async () => {
    const area = clientGatewayMemoryArea();
    const failing = Object.assign({}, area, {
      set: async (items: Record<string, unknown>) => {
        if (Object.keys(items).some((key) => key.startsWith("fluxiq.inFlight."))) throw new Error("storage full");
        await area.set(items);
      }
    });
    const c = reconcileClient(failing);
    await c.reconciliation.sessionReady("wire.1");
    await expect(c.reconciliation.begin({ ...press, sessionId: "wire.1" })).rejects.toThrow("storage full");
    // The host carried the act out anyway, and its result was lost with the worker.
    c.reconciliation.release("cmd-press");
    const question = { sessionId: "wire.1", actionType: "demo.press", parameters: {} };
    expect(await c.reconciliation.reconcile("cmd-press", question)).toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
    await c.reconciliation.sessionReady("wire.1");
    expect(await c.reconciliation.reconcile("cmd-press", question), "a later ready call does not vouch again").toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
    const after = reconcileClient(area);
    expect(await after.reconciliation.reconcile("cmd-press", question)).toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
  });

  it("stops vouching for every recorded session when a command that names no session could not be recorded", async () => {
    const area = clientGatewayMemoryArea();
    const failing = Object.assign({}, area, {
      set: async (items: Record<string, unknown>) => {
        if (Object.keys(items).some((key) => key.startsWith("fluxiq.inFlight."))) throw new Error("storage full");
        await area.set(items);
      }
    });
    const c = reconcileClient(failing);
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    await expect(c.reconciliation.begin(press)).rejects.toThrow("storage full");
    c.reconciliation.release("cmd-press");
    const after = reconcileClient(area);
    for (const sessionId of ["wire.1", "wire.2"]) {
      expect(await after.reconciliation.reconcile("cmd-press", { sessionId, actionType: "demo.press", parameters: {} }), sessionId).toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
    }
  });

  it("still answers not_seen for a session that ended, while its record is kept", async () => {
    const c = reconcileClient(clientGatewayMemoryArea());
    await c.reconciliation.sessionReady("wire.1");
    c.reconciliation.sessionEnded("wire.1");
    expect(await c.reconciliation.reconcile("cmd-a", { sessionId: "wire.1" })).toEqual({ commandId: "cmd-a", state: "not_seen" });
  });
});
