// A client's screen and its answer are checked, screened, sent and kept however deep they nest.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonText, type JsonObject, type JsonValue } from "@fluxiq/contracts/core";
import { environmentHeldValues, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FakeSocket } from "../connection/tests/fake-socket.ts";
import { environmentClientViewIssues } from "../environment-client/index.ts";
import { environmentClientHeldValues, screenEnvironmentClientResult } from "../environment-client/result-text/index.ts";
import { command, ready, sentOf, settle } from "../environment-client/tests/lane.ts";
import { createTestEnvironmentClient } from "../environment-test-client/index.ts";
import { clientGatewayOutboxEntryBytes } from "../outbox/index.ts";
import { createClientGatewayMessage } from "../index.ts";
import { clientGatewayMemoryArea } from "../storage-area/index.ts";
import { kioskEnvironment } from "./environment-fixture.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A chain of rows around `inner`. */
function chain(levels: number, inner: EnvironmentNode): EnvironmentView {
  let node = inner;
  for (let level = levels - 2; level >= 0; level -= 1) node = { ref: `r-${level}`, attributes: { role: "row", text: `Row ${level}` }, children: [node] };
  return { settled: true, nodes: [node] };
}

const read = (ref: string): EnvironmentNode => ({ ref, attributes: { role: "list", text: "Tickets", pin: "tidewater" }, actions: ["read"], secret: ["pin"] });

describe.each([1_000, 10_000])("a screen %i levels deep", (levels) => {
  const view = chain(levels, read("r-inner"));

  it("is checked down to its innermost control, named by its place", () => {
    expect(environmentClientViewIssues(kioskEnvironment, view)).toEqual([]);
    const [issue, ...rest] = environmentClientViewIssues(kioskEnvironment, chain(levels, { ...read("r-inner"), secret: ["text"] }));
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ code: "environment_client.secret_shown" });
    expect(issue!.path === `nodes[0]${".children[0]".repeat(levels - 1)}.secret`).toBe(true);
  });

  it("holds its innermost control's secret, so an answer as deep that repeats it is screened and nothing else is", () => {
    const held = environmentClientHeldValues(kioskEnvironment, [view]);
    const answer = (said: string) => screenEnvironmentClientResult({ commandId: "c", status: "succeeded", payload: { data: chain(levels, { ref: "r", attributes: { text: said } }) as unknown as JsonObject } }, held);
    expect(jsonText(answer("PIN tidewater"))).not.toContain("tidewater");
    expect(jsonText(answer("PIN tidewater")) === jsonText(answer("PIN tidewater again"))).toBe(true);
    expect(jsonText(answer("Harbour tour"))).toContain("Harbour tour");
    expect(jsonText(screenEnvironmentClientResult({ commandId: "c", status: "succeeded", payload: { data: { at: view as unknown as JsonValue } } }, environmentHeldValues(["Tickets"])))).not.toContain("\"Tickets\"");
  });

  it("is sent by a client, and answered from, through its own connection", async () => {
    const lane = await ready({ capture: () => view, perform: () => ({ status: "succeeded", data: { at: chain(levels, { ref: "r", attributes: { text: "Harbour tour" } }) as unknown as JsonValue } }) });
    command(lane.socket(), "command.1", "kiosk.read", {});
    await settle();
    const [update] = sentOf(lane.socket(), "client.state_update");
    expect(jsonText(update!.payload)).toContain("r-inner");
    expect(jsonText(update!.payload)).not.toContain("tidewater");
    const [result] = sentOf(lane.socket(), "client.action_result");
    expect(result!.payload).toMatchObject({ status: "succeeded" });
    expect(jsonText(result!.payload)).toContain("Harbour tour");
    expect(lane.errors).toEqual([]);
  });

  it("is shown and acted on by a test client", async () => {
    const sent: { type: string; payload: unknown }[] = [];
    const client = createTestEnvironmentClient(kioskEnvironment, { screens: { deep: chain(levels, { ref: "r-tap", attributes: { role: "button", text: "Take" }, actions: ["tap"] }) }, on: [{ action: "tap", from: "deep", target: "r-tap", to: "deep" }] });
    await client.attach({ send: async (type, payload) => { sent.push({ type, payload }); } }, { hello: false });
    await client.receive({ type: "server.execute_action", payload: { commandId: "command.1", actionType: "kiosk.tap", parameters: { target: "r-tap" }, lasting: false } });
    expect(sent[0]).toMatchObject({ type: "client.action_result", payload: { status: "succeeded" } });
  });

  it("is measured for the queue, and kept apart from the caller's own copy in storage", async () => {
    const message = createClientGatewayMessage("client.state_update", { state: { view: view as unknown as JsonObject } });
    const bound = { session: "s", projectId: null, recordingId: null };
    expect(clientGatewayOutboxEntryBytes({ binding: bound, message })).toBe(new TextEncoder().encode(jsonText({ binding: bound, message })).length);
    const area = clientGatewayMemoryArea();
    const kept = chain(levels, read("r-inner"));
    await area.set({ kept });
    kept.nodes.length = 0;
    expect(jsonText((await area.get(null)).kept) === jsonText(view)).toBe(true);
  });
});
