// What a client sends is taken however deep it nests; and a message that cannot be followed is refused to the client
// that sent it, in plain words, with the gateway going on: its command read as unanswered, never as having done nothing.
import { describe, expect, it, vi } from "vitest";
import { jsonText, type JsonObject } from "@fluxiq/contracts/core";
import { environmentWorkGrowth } from "../../runtime/environment-nodes/tests/growth.ts";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayEvent, type ClientGatewayServerMessage } from "../index.ts";
import { cloneClientGatewayTraceJson } from "../trace/index.ts";
import { clientGatewayTraceJsonDifferences } from "../trace-replay/comparison/index.ts";
import { clientGatewayCanonicalDigest, clientGatewayCommandResultDigest } from "../service/command-ledger/index.ts";
import { ClientGatewayEventBus } from "../service/index.ts";
import { clientGatewayTraceDeliveredDigest } from "../service/trace-tap/index.ts";
import { clientMessage, ofKind, openTrace, pairClient, traceScope } from "./trace-tap-support.ts";

const SLOW = 60_000;
const exhausted = (): RangeError => new RangeError("Maximum call stack size exceeded");

/** An object `levels` deep, with `said` at its innermost. */
function deep(levels: number, said: string): JsonObject {
  let value: JsonObject = { said };
  for (let level = 1; level < levels; level += 1) value = level % 2 === 0 ? { at: value } : { at: [value] };
  return value;
}

const wide = (size: number): JsonObject => ({ rows: Array.from({ length: size }, (_, at) => ({ at })) });
const wire = (type: string, payload: unknown): string => jsonText({ id: `${type}.1`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 1, payload });

describe.each([1_000, 10_000])("a value %i levels deep", (levels) => {
  const [value, same, other] = [deep(levels, "inner"), deep(levels, "inner"), deep(levels, "other")];

  it("has the digest of what it says, down to its innermost word", () => {
    for (const digest of [clientGatewayTraceDeliveredDigest, clientGatewayCommandResultDigest, (of: unknown) => clientGatewayCanonicalDigest(of, {})]) {
      expect(digest(value)).toMatch(/^(sha256:)?[a-f0-9]{64}$/u);
      expect(digest(value)).toBe(digest(same));
      expect(digest(value)).not.toBe(digest(other));
    }
  });

  it("is still refused by a digest whose own limit is less deep", () => {
    expect(() => clientGatewayCanonicalDigest(value, { maxDepth: 64 })).toThrow("command_ledger.hash_structure_limit");
  });

  it("is copied into a trace whole and frozen", () => {
    const copy = cloneClientGatewayTraceJson(value);
    expect(jsonText(copy)).toBe(jsonText(value));
    let at: unknown = copy;
    for (let level = 0; level < 5; level += 1) {
      expect(Object.isFrozen(at)).toBe(true);
      at = Object.values(at as object)[0];
    }
  });

  it("is compared with another down to the one word they differ in", () => {
    expect(clientGatewayTraceJsonDifferences(value, same, "p", true)).toEqual([]);
    const [difference, ...rest] = clientGatewayTraceJsonDifferences(value, other, "p", true);
    expect(rest).toEqual([]);
    expect(jsonText(difference)).toContain(".said");
  });

  it("comes in over the wire, is recorded in its trace, and is settled and heard with what it says", async () => {
    const scope = traceScope();
    const trace = openTrace("trace.deep");
    const gateway = new ClientGatewayService({ commandTimeoutMs: 20_000, trace: scope.source });
    const client = await pairClient(gateway, "client.deep");
    const heard: ClientGatewayEvent[] = [];
    gateway.onEvent((event) => { heard.push(event); });
    const response = scope.within(trace.recorder, () => gateway.executeAction(client.sessionId, { actionType: "example.press" }));
    await gateway.receiveRaw(client.sessionId, wire("client.state_update", { state: { view: value } }));
    await gateway.receive(client.sessionId, clientMessage("client.state_update", { state: { view: value } }));
    await gateway.receiveRaw(client.sessionId, wire("client.action_result", { commandId: response.commandId, status: "succeeded", payload: { view: value } }));
    expect(jsonText((await response.result).payload)).toBe(jsonText({ view: value }));
    expect(heard.map((event) => event.type)).toEqual(expect.arrayContaining(["client.state_update", "client.action_result"]));
    const events = await trace.events();
    const texts = ofKind(events, "inbound", "client.state_update").map((event) => (event.payload.encoding === "text" ? event.payload.text : ""));
    expect(texts.map((text) => text.includes(jsonText(value)))).toEqual([true, true]);
    expect(ofKind(events, "disposition", "client.action_result")[0]?.payload).toMatchObject({ value: { disposition: "settled", delivered: { result: expect.stringMatching(/^[a-f0-9]{64}$/u) } } });
    await gateway.close();
  }, SLOW);
});

it.each<[string, (value: JsonObject) => unknown]>([
  ["the delivered digest", clientGatewayTraceDeliveredDigest],
  ["the result digest", clientGatewayCommandResultDigest],
  ["the trace copy", cloneClientGatewayTraceJson],
  ["the comparison", (value) => clientGatewayTraceJsonDifferences(value, value, "p", true)]
])("%s takes time in step with the size, deep or wide", (_name, read) => {
  for (const of of [(size: number) => deep(size, "inner"), wide]) {
    const prepare = (size: number) => {
      const value = of(size);
      return () => read(value);
    };
    expect(environmentWorkGrowth(prepare, 600, 6_000)).toBeLessThan(4);
  }
}, SLOW);

describe("a message that nests deeper than it can be followed", () => {
  type Reached = { commands: { settle: ClientGatewayService["receive"]; captures: { settled(commandId: string, result: unknown): Promise<unknown> } } };
  const reach = (gateway: ClientGatewayService): Reached => gateway as unknown as Reached;

  async function gatewayWithTwo() {
    const scope = traceScope();
    const trace = openTrace("trace.refused");
    const gateway = new ClientGatewayService({ commandTimeoutMs: 20_000, trace: scope.source });
    const sender = await pairClient(gateway, "client.sender");
    const beside = await pairClient(gateway, "client.beside");
    return { scope, trace, gateway, sender, beside };
  }

  const errorsTo = (sent: ClientGatewayServerMessage[]) => sent.filter((message) => message.type === "server.error").map((message) => message.payload);
  const REFUSED = { code: "gateway.message_too_deep", message: "The message nests deeper than the gateway can handle, so it was refused." };

  it("is refused to its client with the reason, and the client and the others go on", async () => {
    const { gateway, sender, beside, scope, trace } = await gatewayWithTwo();
    let fail = true;
    const heard: string[] = [];
    gateway.onEvent((event) => { if (fail && event.type === "client.state_update") throw exhausted(); });
    gateway.onEvent((event) => { heard.push(`${event.type} ${event.session.clientId}`); });
    const open = scope.within(trace.recorder, () => gateway.executeAction(sender.sessionId, { actionType: "example.press" }));
    const waiting = gateway.executeAction(beside.sessionId, { actionType: "example.press" });

    await expect(gateway.receiveRaw(sender.sessionId, wire("client.state_update", { state: {} }))).resolves.toBeUndefined();

    expect(errorsTo(sender.sent)).toEqual([REFUSED]);
    expect(errorsTo(beside.sent)).toEqual([]);
    expect(gateway.snapshot().auditLog.filter((entry) => entry.type === "message.too_deep").map((entry) => entry.metadata)).toEqual([expect.objectContaining({ sessionId: sender.sessionId })]);
    expect(ofKind(await trace.events(), "disposition", "client.state_update").map((event) => event.payload)).toEqual([expect.objectContaining({ value: expect.objectContaining({ disposition: "too_deep" }) })]);
    fail = false;
    await gateway.receiveRaw(sender.sessionId, wire("client.state_update", { state: {} }));
    await gateway.receiveRaw(sender.sessionId, wire("client.action_result", { commandId: open.commandId, status: "succeeded" }));
    await gateway.receiveRaw(beside.sessionId, wire("client.action_result", { commandId: waiting.commandId, status: "succeeded" }));
    await expect(open.result).resolves.toMatchObject({ status: "succeeded" });
    await expect(waiting.result).resolves.toMatchObject({ status: "succeeded" });
    expect(heard.filter((each) => each.startsWith("client.state_update"))).toEqual(["client.state_update client.sender", "client.state_update client.sender"]);
    await gateway.close();
  });

  it.each([
    ["can last", true, { status: "unknown", failure: { effect: "ambiguous" } }],
    ["said neither", undefined, { status: "unknown" }],
    ["cannot last", false, { status: "unknown", failure: { effect: "ambiguous", retryable: false } }]
  ])("leaves its waiting command unanswered, read by whether its act %s", async (_act, lasting, read) => {
    const { gateway, sender, beside } = await gatewayWithTwo();
    const response = gateway.executeAction(sender.sessionId, { actionType: "example.press", ...(lasting === undefined ? {} : { lasting }) });
    vi.spyOn(reach(gateway).commands, "settle").mockRejectedValueOnce(exhausted());

    await gateway.receiveRaw(beside.sessionId, wire("client.action_result", { commandId: response.commandId, status: "failed" }));
    expect(errorsTo(beside.sent)).toEqual([REFUSED]);
    const refusedCommands = (): unknown[] => gateway.snapshot().auditLog.filter((entry) => entry.type === "message.too_deep").map((entry) => [entry.metadata?.sessionId, entry.metadata?.commandId]);
    expect(refusedCommands()).toEqual([[beside.sessionId, undefined]]);
    vi.spyOn(reach(gateway).commands, "settle").mockRejectedValueOnce(exhausted());
    await gateway.receiveRaw(sender.sessionId, wire("client.action_result", { commandId: response.commandId, status: "succeeded" }));

    await expect(response.result).resolves.toMatchObject(read);
    expect(errorsTo(sender.sent)).toEqual([REFUSED]);
    expect(refusedCommands()).toEqual(expect.arrayContaining([[beside.sessionId, undefined], [sender.sessionId, response.commandId]]));
    await gateway.close();
  });

  it.each([true, false])("ends the wait of a command whose answer came and could not be taken, and knows nothing of it (sent as lasting: %s)", async (lasting) => {
    const { gateway, sender } = await gatewayWithTwo();
    const response = gateway.executeAction(sender.sessionId, { actionType: "example.press", lasting });
    vi.spyOn(reach(gateway).commands.captures, "settled").mockRejectedValueOnce(exhausted());
    await gateway.receiveRaw(sender.sessionId, wire("client.action_result", { commandId: response.commandId, status: "succeeded" }));
    await expect(response.result).resolves.toMatchObject({ status: "unknown", failure: { effect: "ambiguous", retryable: false } });

    const second = gateway.executeAction(sender.sessionId, { actionType: "example.press", lasting });
    vi.spyOn(reach(gateway).commands.captures, "settled").mockRejectedValueOnce(new Error("storage.unavailable"));
    await expect(gateway.receiveRaw(sender.sessionId, wire("client.action_result", { commandId: second.commandId, status: "succeeded" }))).rejects.toThrow("storage.unavailable");
    await expect(second.result).resolves.toMatchObject({ status: "unknown" });
    await gateway.close();
  });

  it("hides no other failure", async () => {
    const { gateway, sender } = await gatewayWithTwo();
    gateway.onEvent((event) => { if (event.type === "client.state_update") throw new RangeError("Invalid array length"); });
    await expect(gateway.receive(sender.sessionId, clientMessage("client.state_update", { state: {} }))).rejects.toThrow("Invalid array length");
    expect(errorsTo(sender.sent)).toEqual([]);
    await gateway.close();
  });
});

it("every listener hears an event, whatever another makes of it, and the first failure is thrown after all have", async () => {
  const bus = new ClientGatewayEventBus();
  const heard: string[] = [];
  bus.subscribe(() => { throw new Error("first"); });
  bus.subscribe(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    heard.push("second");
    throw new Error("second");
  });
  bus.subscribe(() => { heard.push("third"); });
  await expect(bus.emit({ type: "client.error" } as unknown as ClientGatewayEvent)).rejects.toThrow("first");
  expect(heard.sort()).toEqual(["second", "third"]);
});
