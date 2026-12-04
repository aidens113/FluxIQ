// The screen a recording began in, read from the recording itself: the view Core already held for the session
// when the trace claimed it (`session.claimed`), then the newest view the client sent before the first act, as the
// live store would have kept it. Nothing is guessed (`../start-view.ts`, `../engine-acts.ts`).
import { describe, expect, it } from "vitest";
import type { ClientGatewayService, ClientGatewayTraceEvent, ClientGatewayTraceStore } from "../../../../client-gateway/index.ts";
import type { FluxIQRuntimeCommand, FluxIQRuntimeExecutionContext } from "../../../../runtime/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { environmentOfflineEngineActs, environmentRecordingStartView } from "../index.ts";

const names = environmentNames(kioskEnvironment);

type Recorded = { kind: "inbound" | "outbound" | "lifecycle"; messageType: string; message: unknown; encoding?: "text" | "json" };

/** A recording's events as the store reads them back: only what the start-view reader looks at. */
function recording(...events: Recorded[]): { store: ClientGatewayTraceStore; traceId: string } {
  const read = events.map((event, index) => ({
    kind: event.kind,
    messageType: event.messageType,
    sequence: index + 1,
    payload: event.encoding === "json" ? { encoding: "json", value: event.message } : { encoding: "text", text: JSON.stringify(event.message) }
  })) as unknown as ClientGatewayTraceEvent[];
  return { traceId: "trace.1", store: { readEventRange: async () => read } as unknown as ClientGatewayTraceStore };
}

const viewUpdate = (view: unknown, over: Record<string, unknown> = {}): Recorded => ({
  kind: "inbound", messageType: "client.state_update",
  message: { type: "client.state_update", payload: { state: { view }, metadata: { domainId: "kiosk", inputId: "kiosk.view", ...over } } }
});
/** The record a trace makes when it claims the session: what Core held for it, each as a state update payload. */
const claimed = (...held: unknown[]): Recorded => ({
  kind: "lifecycle", messageType: "session.claimed", encoding: "json",
  message: { event: "session.claimed", sessionId: "s1", clientId: "c1", view: { clientType: "custom", name: "Kiosk" }, ...(held.length === 0 ? {} : { held }) }
});
const heldView = (view: unknown, over: Record<string, unknown> = {}) => ({ state: { view }, metadata: { domainId: "kiosk", inputId: "kiosk.view", ...over } });
const act = (actionType = "kiosk.tap"): Recorded => ({ kind: "outbound", messageType: "server.execute_action", encoding: "json", message: { type: "server.execute_action", payload: { commandId: "c1", actionType, parameters: { target: "r-pay" } } } });

describe("the screen a recording began in", () => {
  it("is the newest view the client sent before the first act of the environment", async () => {
    const first = paymentScreen();
    const asked = paymentScreen({ payRef: "r-pay-moved", payFirst: false });
    const started = await environmentRecordingStartView(recording(viewUpdate(first), viewUpdate(asked), act(), viewUpdate(receiptScreen())), kioskEnvironment, names);
    expect(started).toEqual(asked);
  });

  it("is the view Core already held for the session when the trace claimed it, which no later message carries", async () => {
    const held = paymentScreen();
    const started = await environmentRecordingStartView(recording(claimed(heldView(held)), act(), viewUpdate(receiptScreen())), kioskEnvironment, names);
    expect(started).toEqual(held);
  });

  it("is a view sent after the claim in preference to the one held at it", async () => {
    const later = paymentScreen({ payRef: "r-pay-moved", payFirst: false });
    const started = await environmentRecordingStartView(recording(claimed(heldView(paymentScreen())), viewUpdate(later), act()), kioskEnvironment, names);
    expect(started).toEqual(later);
  });

  it("is not a held state for another environment, another input, or no view at all", async () => {
    expect(await environmentRecordingStartView(recording(claimed(heldView(paymentScreen(), { domainId: "elsewhere" })), act()), kioskEnvironment, names)).toBeUndefined();
    expect(await environmentRecordingStartView(recording(claimed(heldView(paymentScreen(), { inputId: "kiosk.other" })), act()), kioskEnvironment, names)).toBeUndefined();
    expect(await environmentRecordingStartView(recording(claimed(heldView({ nodes: "none" })), act()), kioskEnvironment, names)).toBeUndefined();
    expect(await environmentRecordingStartView(recording(claimed(), act()), kioskEnvironment, names)).toBeUndefined();
    expect(await environmentRecordingStartView(recording(claimed(heldView(paymentScreen(), { domainId: "elsewhere" }), heldView(receiptScreen())), act()), kioskEnvironment, names)).toEqual(receiptScreen());
  });

  it("is not a view the live store refused: the last good one stands", async () => {
    const undeclared = { settled: true, nodes: [{ ref: "r-x", attributes: { text: "X" }, actions: ["fly"] }] };
    expect(await environmentRecordingStartView(recording(claimed(heldView(paymentScreen())), viewUpdate(undeclared), act()), kioskEnvironment, names)).toEqual(paymentScreen());
  });

  it("is not a view sent after the first act, whatever follows it", async () => {
    expect(await environmentRecordingStartView(recording(act(), viewUpdate(paymentScreen())), kioskEnvironment, names)).toBeUndefined();
  });

  it("is not a view for another environment, or another input", async () => {
    const started = await environmentRecordingStartView(recording(viewUpdate(paymentScreen(), { domainId: "elsewhere" }), viewUpdate(paymentScreen(), { inputId: "kiosk.other" }), act()), kioskEnvironment, names);
    expect(started).toBeUndefined();
  });

  it("is not a view that is not a view, and an act of another environment does not end the search", async () => {
    const started = await environmentRecordingStartView(recording(viewUpdate({ nodes: "none" }), act("elsewhere.tap"), viewUpdate(paymentScreen()), act()), kioskEnvironment, names);
    expect(started).toEqual(paymentScreen());
  });

  it("is none for a recording with no act of the environment", async () => {
    expect(await environmentRecordingStartView(recording(viewUpdate(paymentScreen())), kioskEnvironment, names)).toBeUndefined();
  });
});

describe("the offline engine's acts on a recording that holds no view", () => {
  const command = { kind: "execute_action", commandId: "c1", outputId: "kiosk.tap", actionType: "kiosk.tap", parameters: { target: { attributes: { text: "Pay" } } } } as unknown as FluxIQRuntimeCommand;

  function bound(source: { store: ClientGatewayTraceStore; traceId: string }) {
    const sent: unknown[] = [];
    const executeAction = (...args: unknown[]): never => {
      sent.push(args);
      throw new Error("nothing may be sent");
    };
    const gateway = { snapshot: () => ({ sessions: [] }), onEvent: () => () => undefined, executeAction } as unknown as ClientGatewayService;
    const bind = environmentOfflineEngineActs(kioskEnvironment, environmentNodeRules(kioskEnvironment), names);
    return { acts: bind({ gateway, source, projectId: "project.kiosk" }), sent };
  }

  it("answer a step as a client that sent no view does, and send nothing", async () => {
    const { acts, sent } = bound(recording(act()));
    const result = await acts.adapter.execute(command, {} as FluxIQRuntimeExecutionContext);
    expect(result).toMatchObject({ status: "failed", error: "environment.no_client", failure: { effect: "unacted", certainNoEffect: true } });
    expect(sent).toEqual([]);
    acts.close();
  });
});
