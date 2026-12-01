// A command is recorded before it is carried out: first the mark that it was
// received, then its in-flight record. Once the mark is kept, no later failure
// can make the command read as never received. When either write fails,
// `begin` throws, and only an act that cannot last may still be carried out.
// Whatever storage does after that (a session record whose write is slow, a
// removal that fails), a restarted client never answers `not_seen` for it.

import { describe, expect, it } from "vitest";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { ClientGatewayRecordNotKeptError, clientGatewayMayActUnrecorded } from "../index.ts";
import { press, reconcileClient, typing } from "./client.ts";

type Matcher = (key: string) => boolean;

/** A memory area whose writes and removals the test can fail or hold back, by key. */
function controlledArea() {
  const area = clientGatewayMemoryArea();
  let failSet: Matcher = () => false;
  let failRemove: Matcher = () => false;
  let holdSet: Matcher = () => false;
  const held: Array<() => void> = [];
  const controlled: ClientGatewayStorageArea = {
    get: area.get,
    set: async (items) => {
      const keys = Object.keys(items);
      if (keys.some(failSet)) throw new Error("storage full");
      if (keys.some(holdSet)) await new Promise<void>((resolve) => held.push(resolve));
      await area.set(items);
    },
    remove: async (keys) => {
      if ((Array.isArray(keys) ? keys : [keys]).some(failRemove)) throw new Error("storage refused the removal");
      await area.remove(keys);
    }
  };
  return {
    area,
    controlled,
    failSets: (matcher: Matcher) => { failSet = matcher; },
    failRemovals: (matcher: Matcher) => { failRemove = matcher; },
    holdSets: (matcher: Matcher) => { holdSet = matcher; },
    releaseHeld: () => { for (const release of held.splice(0)) release(); }
  };
}

const inFlight: Matcher = (key) => key.startsWith("fluxiq.inFlight.");
const received: Matcher = (key) => key.startsWith("fluxiq.commandSeen.");
const sessionRecord: Matcher = (key) => key.startsWith("fluxiq.sessionHeld.");
const pressQuestion = { sessionId: "wire.1", actionType: "demo.press", parameters: {} };

describe("ClientGatewayCommandReconciliation records a command before it is carried out", () => {
  it("keeps the received mark first, then the in-flight record", async () => {
    const storage = controlledArea();
    const c = reconcileClient(storage.controlled);
    await c.reconciliation.sessionReady("wire.1");
    const written: string[] = [];
    const set = storage.controlled.set;
    storage.controlled.set = async (items) => {
      written.push(...Object.keys(items));
      await set(items);
    };
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    expect(written).toEqual(["fluxiq.commandSeen.cmd-press", "fluxiq.inFlight.cmd-press"]);
  });

  it("when the in-flight record cannot be written while the session record's write is slow, never answers not_seen after a restart", async () => {
    const storage = controlledArea();
    storage.holdSets(sessionRecord);
    const c = reconcileClient(storage.controlled);
    const recording = c.reconciliation.sessionReady("wire.1");
    storage.failSets(inFlight);
    await expect(c.reconciliation.begin({ ...press, sessionId: "wire.1" })).rejects.toThrow("storage full");
    c.reconciliation.release("cmd-press");
    storage.failSets(() => false);
    storage.releaseHeld();
    await recording;
    await new Promise((resolve) => setTimeout(resolve, 0));

    const after = reconcileClient(storage.area);
    expect(await after.reconciliation.reconcile("cmd-press", pressQuestion)).toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
  });

  it("when the in-flight record cannot be written and the session record cannot be removed, never answers not_seen after a restart", async () => {
    const storage = controlledArea();
    const c = reconcileClient(storage.controlled);
    await c.reconciliation.sessionReady("wire.1");
    storage.failSets(inFlight);
    storage.failRemovals(sessionRecord);
    await expect(c.reconciliation.begin({ ...press, sessionId: "wire.1" })).rejects.toThrow("storage full");
    c.reconciliation.release("cmd-press");

    const after = reconcileClient(storage.area);
    expect(await after.reconciliation.reconcile("cmd-press", pressQuestion)).toEqual({ commandId: "cmd-press", state: "unknown", lasting: true });
  });

  it("when the received mark cannot be written, forgets the session record only after its slow write lands, and does not wait for that write", async () => {
    const storage = controlledArea();
    storage.holdSets(sessionRecord);
    const c = reconcileClient(storage.controlled);
    const recording = c.reconciliation.sessionReady("wire.1");
    storage.failSets(received);
    await expect(c.reconciliation.begin({ ...typing, sessionId: "wire.1" }), "begin settles while the session record's write is still held").rejects.toThrow("storage full");
    c.reconciliation.release("cmd-type");
    storage.failSets(() => false);
    storage.releaseHeld();
    await recording;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(Object.keys(await storage.area.get(null)), "the session record that landed late is gone").toEqual([]);
    const after = reconcileClient(storage.area);
    expect(await after.reconciliation.reconcile("cmd-type", { sessionId: "wire.1" })).toEqual({ commandId: "cmd-type", state: "unknown" });
  });

  it("throws a record-not-kept error that lets only an act that cannot last be carried out", async () => {
    const storage = controlledArea();
    const c = reconcileClient(storage.controlled);
    await c.reconciliation.sessionReady("wire.1");
    storage.failSets(inFlight);
    const lasting = await c.reconciliation.begin({ ...press, sessionId: "wire.1" }).then(() => undefined, (error: unknown) => error);
    const passing = await c.reconciliation.begin({ ...typing, sessionId: "wire.1" }).then(() => undefined, (error: unknown) => error);
    expect(lasting).toBeInstanceOf(ClientGatewayRecordNotKeptError);
    expect(lasting).toMatchObject({ code: "client_gateway.record_not_kept", commandId: "cmd-press", lasting: true });
    expect(clientGatewayMayActUnrecorded(lasting)).toBe(false);
    expect(passing).toMatchObject({ commandId: "cmd-type", lasting: false });
    expect(clientGatewayMayActUnrecorded(passing)).toBe(true);
    expect(clientGatewayMayActUnrecorded(new Error("something else")), "an error that is not a record-not-kept error never lets an act run").toBe(false);
  });
});
