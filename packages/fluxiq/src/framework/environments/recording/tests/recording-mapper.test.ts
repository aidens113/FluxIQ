import { describe, expect, it } from "vitest";
import { defineEnvironment, type EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../names/index.ts";
import { environmentNodeMatcher } from "../../nodes/index.ts";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentRecordedAct, environmentRecordingDomain, environmentRecordingMapper } from "../index.ts";

const rules = environmentNodeRules(kioskEnvironment);
const names = environmentNames(kioskEnvironment);
const mapperContext = { signal: new AbortController().signal, elementMatcher: environmentNodeMatcher(rules), following: [] };
const field = kioskNode("r-pin", { role: "field", text: "PIN", pin: "4321", handle: "pin", path: "screen/pin" }, ["type"], { secret: ["pin"] });

/** A recorded domain event as Core's timeline hands it to a mapper. */
function observation(eventType: string, payload: JsonObject) {
  return { observationId: "entry.1", recordingId: "recording.1", domainId: "kiosk", type: "domain_event", timestamp: 5, payload: { type: "domain_event", eventType, payload: { payload } }, metadata: { domainId: "kiosk" } };
}

describe("the environment's recording", () => {
  it("declares one event type per recording mapper", () => {
    expect(environmentRecordingDomain(kioskEnvironment)?.events.map((event) => event.eventType)).toEqual(["pressed"]);
  });

  it("maps a recorded act to the right action, its node saved as identity without the secret", async () => {
    const mapper = environmentRecordingMapper(kioskEnvironment, rules, names);
    const candidate = await mapper(observation("pressed", { node: field as unknown as JsonObject }), mapperContext);
    expect(candidate).toEqual({
      outputId: "kiosk.tap",
      parameters: { target: { attributes: { role: "field", text: "PIN", handle: "pin", path: "screen/pin" } } },
      sourceInputIds: ["kiosk.recorded.tap"],
      confidence: 0.9,
      label: "tap",
      description: "Tap a control on the screen."
    });
  });

  it("maps nothing it cannot read, and lets a mapper's own error through", async () => {
    const mapper = environmentRecordingMapper(kioskEnvironment, rules, names);
    expect(await mapper(observation("swiped", { node: field as unknown as JsonObject }), mapperContext)).toBeNull();
    expect(await mapper(observation("pressed", {}), mapperContext)).toBeNull();
    expect(environmentRecordedAct(kioskEnvironment, rules, { eventType: "pressed", payload: { node: "r-pin" } })).toBeNull();
    const throwing = defineEnvironment({ ...kioskEnvironment, recording: { pressed: () => { throw new Error("mapper broke"); } } });
    expect(() => environmentRecordedAct(throwing, rules, { eventType: "pressed" })).toThrow("mapper broke");
  });

  it("records text typed into a secret target as withheld, to be supplied from the run's parameters", () => {
    const typing = defineEnvironment({
      ...kioskEnvironment,
      recording: {
        typed: (event) => {
          const node = event.payload?.node;
          return node && typeof node === "object" && !Array.isArray(node) ? { action: "type", params: { target: node as unknown as EnvironmentNode, text: String(event.payload?.text) } } : null;
        }
      }
    });
    const secretField = kioskNode("r-pin", { role: "field", text: "PIN", handle: "pin", path: "screen/pin" }, ["type"], { secret: ["pin"] });
    const act = environmentRecordedAct(typing, rules, { eventType: "typed", payload: { node: secretField as unknown as JsonObject, text: "4821" } });
    expect(JSON.stringify(act)).not.toContain("4821");
    expect(act?.parameters.text).toEqual({ $state: { path: "pin" } });
    const plainField = kioskNode("r-amount", { role: "field", text: "Amount", handle: "amount", path: "screen/amount" }, ["type"]);
    expect(environmentRecordedAct(typing, rules, { eventType: "typed", payload: { node: plainField as unknown as JsonObject, text: "12.50" } })?.parameters.text).toBe("12.50");
  });
});
