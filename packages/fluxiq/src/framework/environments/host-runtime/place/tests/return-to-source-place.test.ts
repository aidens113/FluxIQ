import { describe, expect, it } from "vitest";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioSourcePlaceAnswer } from "../../../../../runtime/automation-host/contracts/index.ts";
import type { AutomationStudioFlowNode } from "../../../../../flows/executable/graph/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../../runtime/run-overrides/index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { kioskEnvironment, paymentScreen, receiptScreen } from "../../../tests/made-up-environment.ts";
import { createEnvironmentHostRuntime } from "../../index.ts";
import { environmentPlace, EnvironmentSourcePlaces, returnToEnvironmentSourcePlace } from "../index.ts";

const read: AutomationStudioFlowNode = { id: "read", definitionId: "kiosk.read" };
const tap: AutomationStudioFlowNode = { id: "tap", definitionId: "kiosk.tap" };
const attempt = { attemptId: "read.attempt.1", outputs: {}, startedAt: 10 };

function lane() {
  const context = kioskContext();
  const places = new EnvironmentSourcePlaces(context.store);
  const ask = (source = read, sourceAttempt: typeof attempt | undefined = attempt, environment = context.environment): AutomationStudioSourcePlaceAnswer =>
    returnToEnvironmentSourcePlace({ ...context, environment, places }, { runId: "run.1", invocationId: "main", node: tap, source, ...(sourceAttempt ? { sourceAttempt } : {}) });
  const keep = (at = 11) => places.keep("read", attempt.attemptId, environmentPlace(context.rules, "session.kiosk", context.store.latest("session.kiosk")!), at);
  return { context, places, ask, keep };
}

describe("whether a source step's read may be run again where the run stands", () => {
  it("is yes where this run's own attempt of it stood, and no on another screen", () => {
    const { context, ask, keep } = lane();
    context.client.sendView(paymentScreen());
    keep();
    expect(ask()).toBe("same_place");
    context.client.sendView(receiptScreen());
    expect(ask()).toBe("unavailable");
  });

  it("is told by the place the Flow recorded when this run kept none", async () => {
    const { context, ask } = lane();
    const host = createEnvironmentHostRuntime(context);
    context.client.sendView(paymentScreen());
    const before = host.signRouteState!(await host.observeRouteState!({ projectId: "p", flowId: "f" }));
    const recorded: AutomationStudioFlowNode = { ...read, metadata: { routeSignatures: { before } } };
    expect(ask(recorded, undefined)).toBe("same_place");
    context.client.sendView(receiptScreen());
    expect(ask(recorded, undefined)).toBe("unavailable");
  });

  it("is yes on a screen that says the same of itself though every item on it changed", () => {
    const { context, ask, keep } = lane();
    context.client.sendView({ settled: true, context: { stands: "tickets" }, nodes: paymentScreen().nodes });
    keep();
    context.client.sendView({ settled: true, context: { stands: "tickets" }, nodes: receiptScreen().nodes });
    expect(ask()).toBe("same_place");
    context.client.sendView({ settled: true, context: { stands: "account" }, nodes: receiptScreen().nodes });
    expect(ask()).toBe("unavailable");
  });

  it("is no with no client, a screen not settled, a step that reads nothing, or a read that would do something lasting", () => {
    const { context, ask } = lane();
    expect(ask()).toBe("unavailable");
    context.client.sendView(paymentScreen({ settled: false }));
    expect(ask()).toBe("unavailable");
    context.client.sendView(paymentScreen());
    expect(ask(tap)).toBe("unavailable");
    expect(ask({ id: "other", definitionId: "elsewhere.read" })).toBe("unavailable");
    expect(ask(read, attempt, defineEnvironment({ ...kioskEnvironment, lastingAct: () => "send" }))).toBe("unavailable");
    expect(ask(read, attempt, defineEnvironment({ ...kioskEnvironment, lastingAct: () => { throw new Error("unreadable"); } }))).toBe("unavailable");
    expect(ask()).toBe("same_place");
  });
});

describe("the places a run keeps", () => {
  it("are each run's own, and an older run's attempt is never read as this one's", () => {
    const { context, places, keep } = lane();
    context.client.sendView(paymentScreen());
    runWithAutomationStudioRunOverrides({}, () => {
      keep();
      expect(places.of("read", attempt.attemptId, 10, "session.kiosk")).toBeDefined();
      expect(places.of("read", attempt.attemptId, 12, "session.kiosk"), "kept before the attempt started").toBeUndefined();
    });
    runWithAutomationStudioRunOverrides({}, () => expect(places.of("read", attempt.attemptId, 10, "session.kiosk")).toBeUndefined());
    expect(places.of("read", attempt.attemptId, 10, "session.kiosk")).toBeUndefined();
  });

  it("are kept for the client, until it leaves, by a run with no frame of its own", () => {
    const { context, places, keep } = lane();
    context.client.sendView(paymentScreen());
    keep();
    expect(places.of("read", attempt.attemptId, 10, "session.kiosk")).toBeDefined();
    expect(places.of("read", attempt.attemptId, 10, "session.other")).toBeUndefined();
  });
});
