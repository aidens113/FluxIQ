// What a client applies and acknowledges, and how many session records it
// keeps against a Core that never declares.
//
// - A declaration is applied only on a session open in this process; any
//   other is ignored whole.
// - Retirements and declarations are acknowledged once applied, naming which
//   of those commands this client will still send a result for.
// - A session record stays while the session is open here, a kept mark or
//   in-flight record names it, or the latest declaration named it. Any other
//   goes at the second new session after it was stored, so reconnecting many
//   times without a declaration leaves only a couple behind.

import { describe, expect, it } from "vitest";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { press, reconcileClient, succeeded, typing } from "./client.ts";

async function keys(area: ClientGatewayStorageArea): Promise<string[]> {
  return Object.keys(await area.get(null)).sort();
}

async function sessionRecords(area: ClientGatewayStorageArea): Promise<string[]> {
  return (await keys(area)).filter((key) => key.startsWith("fluxiq.sessionHeld.")).map((key) => key.slice("fluxiq.sessionHeld.".length));
}

describe("ClientGatewayCommandReconciliation applies a declaration only on a session open here", () => {
  it("ignores whole a declaration for a session never ready here", async () => {
    const area = clientGatewayMemoryArea();
    const before = reconcileClient(area);
    await before.reconciliation.sessionReady("wire.1");
    await before.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await before.reconciliation.settled(succeeded("cmd-press"));
    const kept = await keys(area);

    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.declared({ sessionId: "wire.9", commands: [] });
    expect(await keys(area)).toEqual([...kept, "fluxiq.sessionHeld.wire.2"].sort());
    expect(c.acknowledged).toEqual([]);
  });

  it("ignores whole a declaration for a session that has ended here", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await c.reconciliation.settled(succeeded("cmd-press"));
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    c.reconciliation.sessionEnded("wire.2");
    const kept = await keys(area);
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(await keys(area)).toEqual(kept);
    expect(await c.reconciliation.answerRepeat("cmd-press")).toBe("resent");
    expect(c.acknowledged).toEqual([]);
  });
});

describe("ClientGatewayCommandReconciliation acknowledges what it applied", () => {
  it("acknowledges a retirement, naming the retired commands still running here", async () => {
    const c = reconcileClient(clientGatewayMemoryArea());
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await c.reconciliation.settled(succeeded("cmd-press"));
    await c.reconciliation.begin({ ...typing, sessionId: "wire.1" });
    await c.reconciliation.retire(["cmd-press", "cmd-type", "cmd-press"]);
    expect(c.acknowledged).toEqual([{ retired: ["cmd-press", "cmd-type"], reporting: ["cmd-type"] }]);
  });

  it("reports a record left in flight before it acknowledges the retirement", async () => {
    const area = clientGatewayMemoryArea();
    await reconcileClient(area).reconciliation.begin({ ...typing, sessionId: "wire.1" });
    const after = reconcileClient(area);
    await after.reconciliation.retire(["cmd-type"]);
    expect(after.order).toEqual(["result:cmd-type", "ack"]);
    expect(after.acknowledged).toEqual([{ retired: ["cmd-type"], reporting: [] }]);
  });

  it("acknowledges a declaration, naming every command running here, after reporting records left in flight", async () => {
    const area = clientGatewayMemoryArea();
    await reconcileClient(area).reconciliation.begin({ ...typing, sessionId: "wire.1" });
    const after = reconcileClient(area);
    await after.reconciliation.sessionReady("wire.2");
    await after.reconciliation.begin({ ...press, sessionId: "wire.2" });
    await after.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(after.order).toEqual(["result:cmd-type", "ack"]);
    expect(after.acknowledged).toEqual([{ declarationSessionId: "wire.2", reporting: ["cmd-press"] }]);
  });

  it("names a command whose result is still queued when a declaration on a new session leaves it out", async () => {
    // Its result was queued while the socket was down, and the command settled.
    const c = reconcileClient(clientGatewayMemoryArea(), { queued: [succeeded("cmd-press")] });
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await c.reconciliation.settled(succeeded("cmd-press"));
    c.reconciliation.sessionEnded("wire.1");
    // Core gave up on it, and declares on the new session without naming it.
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.declared({ sessionId: "wire.2", commands: [] });
    expect(c.acknowledged).toEqual([{ declarationSessionId: "wire.2", reporting: ["cmd-press"] }]);
    // A retirement of it while the result is still queued names it too.
    await c.reconciliation.retire(["cmd-press"]);
    expect(c.acknowledged.at(-1)).toEqual({ retired: ["cmd-press"], reporting: ["cmd-press"] });
  });

  it("names a retired command whose result is still queued", async () => {
    const c = reconcileClient(clientGatewayMemoryArea(), { queued: [succeeded("cmd-press")] });
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await c.reconciliation.settled(succeeded("cmd-press"));
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.retire(["cmd-press", "cmd-type"]);
    expect(c.acknowledged).toEqual([{ retired: ["cmd-press", "cmd-type"], reporting: ["cmd-press"] }]);
  });

  it("passes a failed acknowledgement on to the host", async () => {
    const c = reconcileClient(clientGatewayMemoryArea(), { acknowledgeFails: "the socket refused the send" });
    await expect(c.reconciliation.retire(["cmd-x"])).rejects.toThrow("the socket refused the send");
  });
});

describe("ClientGatewayCommandReconciliation keeps session records bounded without a declaration", () => {
  it("keeps at most two unreferenced session records over 50 reconnects", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    for (let index = 1; index <= 50; index += 1) {
      if (index > 1) c.reconciliation.sessionEnded(`wire.${index - 1}`);
      await c.reconciliation.sessionReady(`wire.${index}`);
    }
    c.reconciliation.sessionEnded("wire.50");
    expect((await sessionRecords(area)).length).toBeLessThanOrEqual(2);
  });

  it("keeps a session record a kept mark or in-flight record names", async () => {
    const area = clientGatewayMemoryArea();
    const c = reconcileClient(area);
    await c.reconciliation.sessionReady("wire.1");
    await c.reconciliation.begin({ ...press, sessionId: "wire.1" });
    await c.reconciliation.settled(succeeded("cmd-press"));
    c.reconciliation.sessionEnded("wire.1");
    await c.reconciliation.sessionReady("wire.2");
    await c.reconciliation.begin({ ...typing, sessionId: "wire.2" });
    c.reconciliation.release("cmd-type");
    c.reconciliation.sessionEnded("wire.2");
    for (let index = 3; index <= 20; index += 1) {
      await c.reconciliation.sessionReady(`wire.${index}`);
      c.reconciliation.sessionEnded(`wire.${index}`);
    }
    const left = await sessionRecords(area);
    expect(left).toEqual(expect.arrayContaining(["wire.1", "wire.2"]));
    expect(left.filter((sessionId) => !["wire.1", "wire.2"].includes(sessionId)).length).toBeLessThanOrEqual(2);
  });

  it("keeps the records from an earlier process through the first new session, so a declaration on it can still name them, and keeps what the latest declaration named", async () => {
    const area = clientGatewayMemoryArea();
    const before = reconcileClient(area);
    await before.reconciliation.sessionReady("wire.1");
    const after = reconcileClient(area);
    await after.reconciliation.sessionReady("wire.2");
    expect(await sessionRecords(area)).toEqual(["wire.1", "wire.2"]);
    await after.reconciliation.declared({ sessionId: "wire.2", commands: [{ commandId: "cmd-owed", sessionId: "wire.1" }] });
    after.reconciliation.sessionEnded("wire.2");
    for (let index = 3; index <= 20; index += 1) {
      await after.reconciliation.sessionReady(`wire.${index}`);
      after.reconciliation.sessionEnded(`wire.${index}`);
    }
    const left = await sessionRecords(area);
    expect(left, "the latest declaration named it").toContain("wire.1");
    expect(left.length).toBeLessThanOrEqual(3);
    expect(await after.reconciliation.reconcile("cmd-never", { sessionId: "wire.1" })).toEqual({ commandId: "cmd-never", state: "not_seen" });
  });

  it("lets a record from an earlier process go at the second new session when nothing names it", async () => {
    const area = clientGatewayMemoryArea();
    await reconcileClient(area).reconciliation.sessionReady("wire.1");
    const after = reconcileClient(area);
    await after.reconciliation.sessionReady("wire.2");
    after.reconciliation.sessionEnded("wire.2");
    await after.reconciliation.sessionReady("wire.3");
    expect(await sessionRecords(area)).toEqual(["wire.2", "wire.3"]);
    expect(await after.reconciliation.reconcile("cmd-never", { sessionId: "wire.1" }), "dropping it only turns not_seen into unknown").toEqual({ commandId: "cmd-never", state: "unknown" });
  });
});
