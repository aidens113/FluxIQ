// What a run's `context` adds to the attempt's request (t1114 I-2), as the chat door passes the same things.
import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_FLOW_BOOTSTRAP_PERMISSION_ASK_TIMEOUT_MS } from "../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { fluxNodeAttemptRequest } from "../index.ts";

const scope = { goal: "Renew my card.", scope: { acts: ["send" as const, "change" as const] } };

describe("fluxNodeAttemptRequest", () => {
  it("with no context, the spec's scope is the standing grant and nothing else is added", () => {
    expect(fluxNodeAttemptRequest(scope, undefined)).toEqual({ permittedConsequences: ["send_or_publish", "modify_existing", "create_new"] });
  });

  it("the one question at start: the spec's classes are the task's acts, nothing is permitted yet, and the build waits for the answer as the chat's does", () => {
    expect(fluxNodeAttemptRequest(scope, { confirmActs: "at_start" })).toEqual({
      permittedConsequences: [], taskActs: ["send_or_publish", "modify_existing", "create_new"], permissionAskTimeoutMs: AUTOMATION_STUDIO_FLOW_BOOTSTRAP_PERMISSION_ASK_TIMEOUT_MS
    });
  });

  it("humanness, what interpreting cost and the data processing go as the chat sends them", () => {
    const request = fluxNodeAttemptRequest({ goal: "Renew my card.", scope: { acts: [] } }, { humanness: 40, interpretationSpend: { usd: 0.01, calls: 1 }, processing: { process: { columns: ["title"] } } });
    expect(request).toMatchObject({ permittedConsequences: [], humanness: 40, interpretationCostUsd: 0.01, interpretationCalls: 1, taskProcessing: { process: { columns: ["title"] } } });
  });

  it("reads client humanness as context.humanness ?? clientSettings.startingHumanness", () => {
    expect(fluxNodeAttemptRequest({ goal: "Renew my card.", scope: { acts: [] } }, { clientSettings: { startingHumanness: 35 } }).humanness).toBe(35);
    expect(fluxNodeAttemptRequest({ goal: "Renew my card.", scope: { acts: [] } }, { clientSettings: { startingHumanness: 33.6 } }).humanness).toBe(34);
    expect(fluxNodeAttemptRequest({ goal: "Renew my card.", scope: { acts: [] } }, { humanness: 0, clientSettings: { startingHumanness: 35 } }).humanness).toBe(0);
  });

  describe("the action-only declaration of a FluxNode that returns nothing", () => {
    const nothingBack = { ...scope, outputs: { type: "object" as const, properties: {}, additionalProperties: false } };

    it("is made from the spec alone, and for a spec with no property list as well", () => {
      expect(fluxNodeAttemptRequest(nothingBack, undefined)).toHaveProperty("taskProcessing", null);
      expect(fluxNodeAttemptRequest(nothingBack, { taskIdentity: "spec", humanness: 10 })).toHaveProperty("taskProcessing", null);
      expect(fluxNodeAttemptRequest({ ...scope, outputs: { type: "object", additionalProperties: false } }, undefined)).toHaveProperty("taskProcessing", null);
    });

    it.each([
      ["no outputs declared", { outputs: undefined }],
      ["outputs of any value", { outputs: {} }],
      ["an open object", { outputs: { type: "object" as const } }],
      ["an open object that names no property", { outputs: { type: "object" as const, properties: {} } }],
      ["a record of values", { outputs: { type: "object" as const, additionalProperties: { type: "string" as const } } }],
      ["a property", { outputs: { type: "object" as const, properties: { price: { type: "number" as const } }, additionalProperties: false } }],
      ["a list", { outputs: { type: "array" as const } }],
      ["a value that may be null", { outputs: { type: ["object" as const, "null" as const], additionalProperties: false } }],
      ["no lasting act granted", { scope: { acts: [] } }]
    ])("is not made for %s", (_what, over) => {
      expect(fluxNodeAttemptRequest({ ...nothingBack, ...over }, undefined)).not.toHaveProperty("taskProcessing");
    });

    it("is made whatever words the goal uses, since only the spec's outputs say whether rows are asked for", () => {
      expect(fluxNodeAttemptRequest({ ...nothingBack, goal: "Renew my card and extract my loans, rows and columns." }, undefined)).toHaveProperty("taskProcessing", null);
    });

    it("is not made for a task known by its words, whose kept declaration other requests share, nor over the client's own", () => {
      expect(fluxNodeAttemptRequest(nothingBack, { taskIdentity: "words" })).not.toHaveProperty("taskProcessing");
      expect(fluxNodeAttemptRequest(nothingBack, { processing: { process: { columns: ["title"] } } })).toHaveProperty("taskProcessing", { process: { columns: ["title"] } });
    });
  });
});
