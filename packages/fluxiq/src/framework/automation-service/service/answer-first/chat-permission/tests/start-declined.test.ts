// The task's start reports what the person refused that the task needs (t1144, WF-9): the no just given, or one the chat already held.
import { describe, expect, it } from "vitest";
import {
  AUTOMATION_STUDIO_ACTION_PERMISSION_REQUEST_SCHEMA_VERSION,
  isAutomationStudioActionConsequence,
  type AutomationStudioActionConsequence,
  type AutomationStudioActionPermissionRequest
} from "../../../../../../runtime/action-permission-requests/index.ts";
import type { AutomationStudioFlowBootstrapStartPermission } from "../../../../../../runtime/flow-authoring/bootstrap/index.ts";
import { automationStudioAnswerFirstPermissionAtStart } from "../start.ts";

const stores = { paths: { root: undefined }, flows: { flowDirectory: () => "" }, projects: { ensureProjectStructure: async () => undefined } } as unknown as Parameters<typeof automationStudioAnswerFirstPermissionAtStart>[0]["stores"];

function stubAsked(missing: AutomationStudioActionConsequence[]): AutomationStudioActionPermissionRequest {
  return {
    schemaVersion: AUTOMATION_STUDIO_ACTION_PERMISSION_REQUEST_SCHEMA_VERSION,
    requestId: "permission.1",
    requestedAtMs: 0,
    action: { kind: "exploration_step", id: "task.start", ref: "task.start", verb: "run" },
    control: { name: null, kind: null },
    consequences: [...missing],
    missing: [...missing],
    reason: { stage: "authoring", instructionIds: [] },
    authority: { granted: [], instructed: [] },
    sentence: ""
  };
}

async function started(owner: object, answer: { outcome?: "granted" | "declined" | "unanswered"; missing?: AutomationStudioActionConsequence[] }, taskActs?: string[]) {
  return await automationStudioAnswerFirstPermissionAtStart({
    owner, stores, projectId: "p", flowId: "f", instructionText: "Throw the slip away", taskActs, carriedOn: false,
    permissions: {
      askAtStart: async (request): Promise<AutomationStudioFlowBootstrapStartPermission> => ({
        classes: (request.classes ?? []).filter(isAutomationStudioActionConsequence),
        ...(answer.outcome ? { outcome: answer.outcome, asked: stubAsked(answer.missing ?? []) } : {})
      })
    }
  });
}

describe("what the start says was refused", () => {
  it("names the classes of the question the person answered no to", async () => {
    expect((await started({}, { outcome: "declined", missing: ["delete"] }, ["delete"])).declined).toEqual(["delete"]);
  });

  it("names nothing for a yes or for no answer", async () => {
    expect((await started({}, { outcome: "granted", missing: ["delete"] }, ["delete"])).declined).toEqual([]);
    expect((await started({}, { outcome: "unanswered", missing: ["delete"] }, ["delete"])).declined).toEqual([]);
  });

  it("names a refusal the chat held earlier, for a class the task needs and no other", async () => {
    const owner = {};
    const { automationStudioAnswerFirstChatPermissionOf } = await import("../store-of.ts");
    const chat = automationStudioAnswerFirstChatPermissionOf(owner, stores);
    await chat.heard("p", "f", { outcome: "declined", classes: ["delete", "move_money"], requestId: "permission.1" });
    expect((await started(owner, {}, ["delete"])).declined).toEqual(["delete"]);
  });
});
