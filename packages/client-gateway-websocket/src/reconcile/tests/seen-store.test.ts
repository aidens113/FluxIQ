// The command ids a client has received: remembered past their records, until Core retires them.

import { describe, expect, it } from "vitest";
import { clientGatewayMemoryArea } from "../../storage-area/index.ts";
import { ClientGatewaySeenCommandStore } from "../index.ts";

describe("ClientGatewaySeenCommandStore", () => {
  it("remembers a marked id under the default prefix, with whether its act can be lasting, and nothing else", async () => {
    const area = clientGatewayMemoryArea();
    const seen = new ClientGatewaySeenCommandStore(area);
    await seen.mark("cmd-1", 10, false);
    expect(await seen.has("cmd-1")).toBe(true);
    expect(await seen.has("cmd-2")).toBe(false);
    expect(await seen.read("cmd-1")).toEqual({ at: 10, committing: false });
    expect(await area.get(null)).toEqual({ "fluxiq.commandSeen.cmd-1": { at: 10, committing: false } });
  });

  it("keeps ids under the key prefix it is given", async () => {
    const area = clientGatewayMemoryArea();
    await new ClientGatewaySeenCommandStore(area, { keyPrefix: "demo.seen." }).mark("cmd-1", 10);
    expect(await area.get(null)).toEqual({ "demo.seen.cmd-1": { at: 10 } });
    expect(await new ClientGatewaySeenCommandStore(area).has("cmd-1")).toBe(false);
  });

  it("keeps every id however many there are, and forgets exactly the one it is told to", async () => {
    const area = clientGatewayMemoryArea();
    const seen = new ClientGatewaySeenCommandStore(area);
    for (let index = 0; index < 300; index += 1) await seen.mark(`cmd-${index}`, index);
    expect(await seen.has("cmd-0")).toBe(true);
    expect(Object.keys(await area.get(null))).toHaveLength(300);
    await seen.forget("cmd-0");
    expect(await seen.has("cmd-0")).toBe(false);
    expect(await seen.has("cmd-1")).toBe(true);
  });

  it("reads an id an older build kept as a bare time, as received with its act's lasting unknown", async () => {
    const area = clientGatewayMemoryArea();
    await area.set({ "fluxiq.commandSeen.cmd-old": 7, "fluxiq.commandSeen.cmd-bad": "x" });
    const seen = new ClientGatewaySeenCommandStore(area);
    expect(await seen.read("cmd-old")).toEqual({ at: 7 });
    expect(await seen.has("cmd-bad")).toBe(false);
  });

  it("keeps the session an id came on, and lists every id with what is kept of it", async () => {
    const area = clientGatewayMemoryArea();
    const seen = new ClientGatewaySeenCommandStore(area);
    await seen.mark("cmd-1", 10, true, "wire.1");
    await area.set({ "fluxiq.commandSeen.cmd-old": 7, "fluxiq.commandSeen.cmd-bad": "x", "other.key": 1 });
    expect(await seen.read("cmd-1")).toEqual({ at: 10, committing: true, sessionId: "wire.1" });
    expect(await seen.all()).toEqual([{ commandId: "cmd-1", at: 10, committing: true, sessionId: "wire.1" }, { commandId: "cmd-old", at: 7 }]);
  });

  it("records each session held under its own key and prefix, and forgets exactly the one it is told to", async () => {
    const area = clientGatewayMemoryArea();
    const seen = new ClientGatewaySeenCommandStore(area, { keyPrefix: "demo.seen.", sessionKeyPrefix: "demo.session." });
    await seen.markSession("wire.1", 10);
    await seen.markSession("wire.2", 20);
    await seen.mark("cmd-1", 30);
    expect(await area.get(null)).toEqual({ "demo.session.wire.1": { at: 10 }, "demo.session.wire.2": { at: 20 }, "demo.seen.cmd-1": { at: 30 } });
    expect(await seen.hasSession("wire.1")).toBe(true);
    expect((await seen.sessions()).sort()).toEqual(["wire.1", "wire.2"]);
    expect(await seen.all(), "session records are not ids").toEqual([{ commandId: "cmd-1", at: 30 }]);
    await seen.forgetSession("wire.1");
    expect(await seen.hasSession("wire.1")).toBe(false);
    expect(await seen.sessions()).toEqual(["wire.2"]);
  });
});
