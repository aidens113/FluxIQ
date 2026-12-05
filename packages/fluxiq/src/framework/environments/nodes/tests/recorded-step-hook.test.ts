import { describe, expect, it } from "vitest";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentNames } from "../../names/index.ts";
import { kioskEnvironment, kioskNode } from "../../tests/made-up-environment.ts";
import { environmentNodeRuntime } from "../index.ts";

describe("the environment's native node runtime", () => {
  it("gives a recording environment's domain the reader of its recorded steps, which the build reads a recording through", () => {
    const names = environmentNames(kioskEnvironment);
    const read = environmentNodeRuntime(kioskEnvironment, environmentNodeRules(kioskEnvironment), names).getTargetHooks(names.domainId)?.recordedStepReader;
    expect(read).toBeTypeOf("function");
    const pay = kioskNode("r-pay", { role: "button", text: "Pay", handle: "pay" }, ["tap"]) as unknown as JsonObject;
    expect(read?.({ kind: "pressed", entry: { type: "domain_event", id: "e", recordingId: "r", timestamp: 1, monotonicOffsetMs: 1, sequence: 1, sourceId: "s", eventType: "pressed", payload: { payload: { node: pay } } } })).toMatchObject({ label: "\"Pay\"", role: "button", secret: false });
  });

  it("gives an environment that records nothing no reader", () => {
    const silent = defineEnvironment({ ...kioskEnvironment, recording: {} });
    const names = environmentNames(silent);
    expect(environmentNodeRuntime(silent, environmentNodeRules(silent), names).getTargetHooks(names.domainId)?.recordedStepReader).toBeUndefined();
  });
});
