// What a run's `context` adds to the attempt's request (t1114 I-2), as the chat door passes the same things.
import { describe, expect, it } from "vitest";
import { AUTOMATION_STUDIO_FLOW_BOOTSTRAP_PERMISSION_ASK_TIMEOUT_MS } from "../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { fluxNodeAttemptRequest } from "../index.ts";

const scope = { scope: { acts: ["send" as const, "change" as const] } };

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
    const request = fluxNodeAttemptRequest({ scope: { acts: [] } }, { humanness: 40, interpretationSpend: { usd: 0.01, calls: 1 }, processing: { process: { columns: ["title"] } } });
    expect(request).toMatchObject({ permittedConsequences: [], humanness: 40, interpretationCostUsd: 0.01, interpretationCalls: 1, taskProcessing: { process: { columns: ["title"] } } });
  });
});
