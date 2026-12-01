// Core's declaration (`server.outstanding_commands`): when a session becomes
// ready, Core names every earlier command it may still ask about. The client
// forgets everything it keeps from before that session that is not named, so
// nothing grows without end after a Core restart or a long absence, and never
// touches what was received on a session still open, or what Core may still
// ask about.

import { describe, expect, it } from "vitest";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { press, reconcileClient, succeeded, typing } from "./client.ts";

const pressOn = (commandId: string, sessionId: string) => ({ commandId, actionType: "demo.press", parameters: {}, sessionId });

async function keys(area: ClientGatewayStorageArea): Promise<string[]> {
  return Object.keys(await area.get(null)).sort();
}

describe("ClientGatewayCommandReconciliation.declared", () => {
  it("after a Core restart, a declaration naming nothing forgets the owed id, its session and its answer", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await c.reconciliation.settled(succeeded("cmd-press"));
    expect(await c.reconciliation.reconcile("cmd-press", { sessionId: "wire.1" })).toMatchObject({ state: "landed" });
    c.reconciliation.sessionEnded("wire.1");

    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(await keys(area)).toEqual(["fluxiq.sessionHeld.wire.2"]);
    expect(await c.reconciliation.reconcile("cmd-press", { sessionId: "wire.1", actionType: "demo.press" }), "forgotten, and never vouched for").toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
    expect(await c.reconciliation.answerRepeat("cmd-press"), "its answer is gone too").toBeUndefined();
  });

  it("keeps what the declaration names: the id, its answer and its session's record", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    for (const id of ["cmd-a", "cmd-b"]) {
      await c.reconciliation.begin(pressOn(id, "wire.1"));
      await c.reconciliation.settled(succeeded(id));
    }
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [{ commandId: "cmd-a", sessionId: "wire.1" }] });
    expect(await keys(area)).toEqual(["fluxiq.commandSeen.cmd-a", "fluxiq.sessionHeld.wire.1", "fluxiq.sessionHeld.wire.2"]);
    expect(await c.reconciliation.reconcile("cmd-a", { sessionId: "wire.1" })).toMatchObject({ state: "landed" });
    expect(await c.reconciliation.answerRepeat("cmd-b")).toBeUndefined();
  });

  it("forgets everything from before a client absent across many closes, its records left by an earlier worker included", async () => {
    const area = clientGatewayMemoryArea();
    const before = reconcileClient(area);
    for (let index = 1; index <= 30; index += 1) {
      await before.reconciliation.sessionReady(`wire.${index}`);
      await before.reconciliation.begin(pressOn(`cmd-${index}`, `wire.${index}`));
      if (index < 30) await before.reconciliation.settled(succeeded(`cmd-${index}`));
      before.reconciliation.sessionEnded(`wire.${index}`);
    }
    await area.set({ "fluxiq.commandSeen.cmd-old-build": 7 });

    const after = reconcileClient(area);
    await after.reconciliation.sessionReady("wire.90");
    await after.reconciliation.declared({ sessionId: "wire.90", commands: [{ commandId: "cmd-12", sessionId: "wire.12" }] });
    expect(await keys(area)).toEqual(["fluxiq.commandSeen.cmd-12", "fluxiq.sessionHeld.wire.12", "fluxiq.sessionHeld.wire.90"]);
    expect(after.sent.map((result) => [result.commandId, result.payload?.status]), "the record left in flight is reported before it goes").toEqual([["cmd-30", "interrupted"]]);
    expect(await after.reconciliation.reportLeftovers()).toBe(0);
  });

  it("never touches what was received on a session open when the declaring one became ready, even once it has ended", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin(pressOn("cmd-a", "wire.1"));
    await c.reconciliation.settled(succeeded("cmd-a"));
    await c.reconciliation.sessionReady("wire.2");
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(await keys(area)).toEqual(["fluxiq.commandSeen.cmd-a", "fluxiq.sessionHeld.wire.1", "fluxiq.sessionHeld.wire.2"]);
    expect(await c.reconciliation.reconcile("cmd-a", { sessionId: "wire.1" })).toMatchObject({ state: "landed" });
  });

  it("never touches what was received on the declaring session, or on one ready since", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.begin(pressOn("cmd-a", "wire.2"));
    await c.reconciliation.settled(succeeded("cmd-a"));
    await c.reconciliation.sessionReady("wire.3");
    await c.reconciliation.begin(pressOn("cmd-b", "wire.3"));
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(await keys(area)).toEqual(["fluxiq.commandSeen.cmd-a", "fluxiq.commandSeen.cmd-b", "fluxiq.inFlight.cmd-b", "fluxiq.sessionHeld.wire.2", "fluxiq.sessionHeld.wire.3"]);
    expect(c.sent).toEqual([]);
  });

  it("forgets a not_seen refusal from before that is not named, and keeps one on a session it spares", async () => {
    const c = reconcileClient(clientGatewayMemoryArea());
    await c.reconciliation.sessionReady("wire.1");
    expect(await c.reconciliation.reconcile("cmd-gone", { sessionId: "wire.1" })).toMatchObject({ state: "not_seen" });
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    expect(await c.reconciliation.reconcile("cmd-gone-2", { sessionId: "wire.2" })).toMatchObject({ state: "not_seen" });
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(await c.reconciliation.answerRepeat("cmd-gone"), "the old refusal is forgotten").toBeUndefined();
    expect(await c.reconciliation.answerRepeat("cmd-gone-2"), "the refusal on the declaring session stays").toBe("refused");
  });

  it("reports a record left in flight once when a declaration and a retirement race over it", async () => {
    const area = clientGatewayMemoryArea();
    await reconcileClient(area).reconciliation.begin({ ...typing, sessionId: "wire.1" });
    const after = reconcileClient(area);
    await after.reconciliation.sessionReady("wire.2");
    await Promise.all([after.reconciliation.declared({ sessionId: "wire.2", commands: [] }), after.reconciliation.retire(["cmd-type"])]);
    expect(after.sent.map((result) => result.payload?.status)).toEqual(["interrupted"]);
    expect(await keys(area)).toEqual(["fluxiq.sessionHeld.wire.2"]);
  });

  it("reports a record left in flight once when a declaration and the report of leftovers race over it", async () => {
    const area = clientGatewayMemoryArea();
    await reconcileClient(area).reconciliation.begin({ ...typing, sessionId: "wire.1" });
    const after = reconcileClient(area);
    await after.reconciliation.sessionReady("wire.2");
    await Promise.all([after.reconciliation.reportLeftovers(), after.reconciliation.declared({ sessionId: "wire.2", commands: [] })]);
    expect(after.sent.map((result) => result.payload?.status)).toEqual(["interrupted"]);
  });

  it("keeps an id the declaration names while a retirement of other ids races it", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    for (const id of ["cmd-a", "cmd-b"]) {
      await c.reconciliation.begin(pressOn(id, "wire.1"));
      await c.reconciliation.settled(succeeded(id));
    }
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    await Promise.all([
      c.reconciliation.retire(["cmd-b"]),
      c.reconciliation.declared({ sessionId: "wire.2", commands: [{ commandId: "cmd-a", sessionId: "wire.1" }, { commandId: "cmd-b", sessionId: "wire.1" }] })
    ]);
    expect(await keys(area)).toEqual(["fluxiq.commandSeen.cmd-a", "fluxiq.sessionHeld.wire.1", "fluxiq.sessionHeld.wire.2"]);
    expect(await c.reconciliation.reconcile("cmd-a", { sessionId: "wire.1" })).toMatchObject({ state: "landed" });
  });

  it("keeps a command that arrives while the declaration is being applied, even one with an id from before", async () => {
    const area = clientGatewayMemoryArea();
    const first = reconcileClient(area);
    await first.reconciliation.sessionReady("wire.1");
    await first.reconciliation.begin(pressOn("cmd-old", "wire.1"));
    await first.reconciliation.settled(succeeded("cmd-old"));

    let arrive: (() => Promise<unknown>) | undefined;
    const slow: ClientGatewayStorageArea = {
      get: async (keys) => {
        const arriving = arrive;
        arrive = undefined;
        if (arriving) await arriving();
        return await area.get(keys);
      },
      set: area.set,
      remove: area.remove
    };
    const c = reconcileClient(slow);
    await c.reconciliation.sessionReady("wire.2");
    arrive = async () => {
      for (const id of ["cmd-new", "cmd-old"]) {
        expect(await c.reconciliation.answerRepeat(id)).toBeUndefined();
        await c.reconciliation.begin(pressOn(id, "wire.2"));
      }
    };
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(await keys(area)).toEqual(["fluxiq.commandSeen.cmd-new", "fluxiq.commandSeen.cmd-old", "fluxiq.inFlight.cmd-new", "fluxiq.inFlight.cmd-old", "fluxiq.sessionHeld.wire.2"]);
    expect(c.sent).toEqual([]);
  });

  it("records the declaring session first when the declaration comes before the session was marked ready", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.declared({ sessionId: "wire.5", commands: [] });
    expect(await keys(area)).toEqual(["fluxiq.sessionHeld.wire.5"]);
    expect(await c.reconciliation.reconcile("cmd-x", { sessionId: "wire.5" })).toMatchObject({ state: "not_seen" });
  });
});
