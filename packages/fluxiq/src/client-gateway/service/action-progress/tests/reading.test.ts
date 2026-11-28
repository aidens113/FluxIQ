import { CLIENT_GATEWAY_ACTION_PROGRESS_KINDS, CLIENT_GATEWAY_ACTION_PROGRESS_REASONS } from "@fluxiq/contracts/client-gateway";
import { describe, expect, it } from "vitest";
import { readClientGatewayActionProgress } from "../index.ts";

describe("reading a client's progress on a running command (t1099)", () => {
  it("keeps every kind and reason the contract names, in its closed shape", () => {
    for (const kind of CLIENT_GATEWAY_ACTION_PROGRESS_KINDS) expect(readClientGatewayActionProgress({ commandId: "command.1", kind })).toEqual({ commandId: "command.1", kind });
    for (const reason of CLIENT_GATEWAY_ACTION_PROGRESS_REASONS) expect(readClientGatewayActionProgress({ commandId: "command.1", kind: "retrying", reason })?.reason).toBe(reason);
  });

  it("drops a message with no usable command id or an unknown kind", () => {
    for (const payload of [null, "text", [], {}, { kind: "humanness" }, { commandId: "", kind: "humanness" }, { commandId: "   ", kind: "humanness" }, { commandId: 7, kind: "humanness" }, { commandId: "command.1" }, { commandId: "command.1", kind: "dreaming" }, { commandId: "command.1", kind: "thinking" }]) {
      expect(readClientGatewayActionProgress(payload)).toBeUndefined();
    }
  });

  it("drops only an unknown reason, so the kind's own words still tell the wait", () => {
    expect(readClientGatewayActionProgress({ commandId: "command.1", kind: "page_loading", reason: "teleporting" })).toEqual({ commandId: "command.1", kind: "page_loading" });
    expect(readClientGatewayActionProgress({ commandId: "command.1", kind: "page_loading", reason: 3 })).toEqual({ commandId: "command.1", kind: "page_loading" });
  });

  it("rounds seconds to whole seconds and keeps them only within 0..600", () => {
    const seconds = (value: unknown) => readClientGatewayActionProgress({ commandId: "command.1", kind: "site_pace", seconds: value })?.seconds;
    expect(seconds(4.4)).toBe(4);
    expect(seconds(4.5)).toBe(5);
    expect(seconds(0)).toBe(0);
    expect(Object.is(seconds(-0.4), 0)).toBe(true);
    expect(seconds(600)).toBe(600);
    expect(seconds(600.4)).toBe(600);
    expect(seconds(601)).toBeUndefined();
    expect(seconds(-1)).toBeUndefined();
    expect(seconds(Number.NaN)).toBeUndefined();
    expect(seconds(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(seconds("5")).toBeUndefined();
  });

  it("never copies a field the contract does not name", () => {
    const read = readClientGatewayActionProgress({ commandId: "command.1", kind: "humanness", text: "https://example.test/secret", page: { html: "<p/>" } });
    expect(read).toEqual({ commandId: "command.1", kind: "humanness" });
  });
});
