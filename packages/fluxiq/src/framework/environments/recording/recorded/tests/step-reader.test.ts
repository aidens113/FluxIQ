import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import type { JsonObject } from "../../../../../core/index.ts";
import type { TimelineEntry } from "../../../../../flows/authoring/model/index.ts";
import { supportingRecordingSteps } from "../../../../automation-service/service/instruction-led/index.ts";
import { kioskEnvironment, kioskNode } from "../../../tests/made-up-environment.ts";
import { environmentRecordedStepReader } from "../index.ts";

function nodeOf(value: unknown): EnvironmentNode | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as EnvironmentNode : undefined;
}

describe("the reading of a defined environment's recorded step", () => {
  const environment = defineEnvironment({
    ...kioskEnvironment,
    recording: {
      pressed: (event) => {
        const node = nodeOf(event.payload?.node);
        return node ? { action: "tap", params: { target: node } } : null;
      },
      typed: (event) => {
        const node = nodeOf(event.payload?.node);
        return node && typeof event.payload?.text === "string" ? { action: "type", params: { target: node, text: event.payload.text } } : null;
      },
      paid: (event) => {
        const node = nodeOf(event.payload?.node);
        return node ? { action: "pay", params: { target: node, amount: 12.5 } } : null;
      },
      pointed: () => ({ action: "tap", params: { target: "r-pay" } }),
      undeclared: (event) => ({ action: "fly", params: { target: nodeOf(event.payload?.node)! } })
    }
  });
  const read = environmentRecordedStepReader(environment);
  const pay = kioskNode("r-pay", { role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay", area: { x: 10, y: 400, width: 80, height: 30 } }, ["tap", "pay"]);
  const amount = kioskNode("r-amount", { role: "field", text: "Amount", value: "12.50", handle: "amount", path: "screen/amount" }, ["type", "tap"]);
  const pin = kioskNode("r-pin", { role: "field", text: "PIN", pin: "4321", handle: "pin", path: "screen/pin" }, ["type"], { secret: ["pin"] });

  let sequence = 0;
  function entry(eventType: string, payload: JsonObject): TimelineEntry {
    sequence += 1;
    return { type: "domain_event", id: `entry.${sequence}`, recordingId: "recording.1", timestamp: sequence, monotonicOffsetMs: sequence, sequence, sourceId: "client.kiosk", eventType, payload: { payload }, metadata: { domainId: "kiosk" } };
  }
  const node = (value: EnvironmentNode): JsonObject => value as unknown as JsonObject;

  it("says a step with the act's node as the model is shown it: its shown attributes, no ref, nothing unshown", () => {
    expect(read({ kind: "pressed", entry: entry("pressed", { node: node(pay) }) })).toEqual({ secret: false, identity: ["button", "Pay", "pay", "screen/actions/pay"], label: "\"Pay\"", role: "button", entersValue: false, undoes: false });
  });

  it("labels a step that puts a value in by the node's naming words alone, never the value it took or holds", () => {
    const reading = read({ kind: "typed", entry: entry("typed", { node: node(amount), text: "99.95" }) });
    expect(reading).toMatchObject({ secret: false, label: "\"Amount\"", role: "field", entersValue: true });
    expect(JSON.stringify(reading)).not.toMatch(/99\.95|12\.50/u);
    expect(read({ kind: "paid", entry: entry("paid", { node: node(pay) }) })).toMatchObject({ label: "\"Pay\"", entersValue: true });
  });

  it("marks an act on a node with a secret attribute secret, and never says the secret's value", () => {
    const reading = read({ kind: "typed", entry: entry("typed", { node: node(pin), text: "4821" }) });
    expect(reading?.secret).toBe(true);
    expect(JSON.stringify(reading)).not.toMatch(/4321|4821/u);
  });

  it("reads an entry the environment's mapper reads as no act as nothing the person did", () => {
    expect(read({ kind: "pointed", entry: entry("pointed", {}) })).toBeNull();
    expect(read({ kind: "undeclared", entry: entry("undeclared", { node: node(pay) }) })).toBeNull();
    expect(read({ kind: "swiped", entry: entry("swiped", { node: node(pay) }) })).toBeNull();
    expect(read({ kind: "pressed", entry: entry("pressed", {}) })).toBeNull();
  });

  it("reaches the build model as steps: each act's shown words, the secret one only counted, no ref, value or unshown attribute", () => {
    const timeline = [entry("pressed", { node: node(pay) }), entry("typed", { node: node(amount), text: "99.95" }), entry("typed", { node: node(pin), text: "4821" }), entry("pressed", { node: node(pay) })];
    const shown = supportingRecordingSteps(timeline, read);
    expect(shown).toEqual({
      steps: [
        { kind: "pressed", label: "\"Pay\"", role: "button" },
        { kind: "typed", label: "\"Amount\"", role: "field", valueEntered: true },
        { kind: "pressed", label: "\"Pay\"", role: "button" }
      ],
      withheldSteps: 1
    });
    expect(JSON.stringify(shown)).not.toMatch(/r-pay|r-amount|r-pin|screen\/|99\.95|12\.50|4321|4821|handle/u);
    expect(supportingRecordingSteps(timeline, undefined)).toEqual({ steps: [], withheldSteps: 4 });
  });
});

describe("the reading of a step on several nodes, and of a node's state", () => {
  it("writes each node after its parameter's path, and leaves a state out", () => {
    const environment = defineEnvironment({
      ...kioskEnvironment,
      attributes: { ...kioskEnvironment.attributes, on: { showToModel: true, state: "chosen" }, note: { showToModel: true } },
      actions: { ...kioskEnvironment.actions, drag: { description: "Drag a control onto another.", params: z.object({ target: environmentNodeId(), onto: environmentNodeId() }) } },
      recording: {
        dragged: (event) => {
          const from = nodeOf(event.payload?.from), onto = nodeOf(event.payload?.onto);
          return from && onto ? { action: "drag", params: { target: from, onto } } : null;
        }
      }
    });
    const from = kioskNode("r-a", { role: "row", text: "Night ferry", on: true, note: "late", handle: "a" }, ["drag"]);
    const onto = kioskNode("r-b", { role: "list", text: "Tickets", handle: "b" }, []);
    const reading = environmentRecordedStepReader(environment)({ kind: "dragged", entry: { type: "domain_event", id: "e", recordingId: "r", timestamp: 1, monotonicOffsetMs: 1, sequence: 1, sourceId: "s", eventType: "dragged", payload: { payload: { from: from as unknown as JsonObject, onto: onto as unknown as JsonObject } } } });
    expect(reading).toMatchObject({ label: "target: row \"Night ferry\" note=\"late\"; onto: list \"Tickets\"", entersValue: false });
    expect(reading?.role).toBeUndefined();
    expect(reading?.label).not.toMatch(/on|true|r-a|r-b|handle/u);
  });
});
