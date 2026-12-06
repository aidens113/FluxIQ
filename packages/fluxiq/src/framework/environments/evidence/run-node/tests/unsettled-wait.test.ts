import { defineEnvironment, environmentNodeId, type EnvironmentAction, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import { describe, expect, it } from "vitest";
import { readClientGatewayActionResult } from "../../../../../client-gateway/service/index.ts";
import type { JsonObject } from "../../../../../core/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { fakeKioskClient } from "../../../tests/fake-client.ts";
import { EnvironmentRunViews, environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";
import type { EnvironmentCallContext } from "../../call-context.ts";
import { EnvironmentViewStore } from "../../../views/index.ts";

const SCOPE = { projectId: "project.wait", flowId: "flow.wait" };

function view(settled: boolean, says = settled ? "Loaded" : "Loading"): EnvironmentView {
  return {
    settled,
    nodes: [
      { ref: "r-press", attributes: { role: "button", text: "Continue" }, actions: ["press"] },
      { ref: "r-says", attributes: { role: "note", text: says } }
    ]
  };
}

function setup() {
  const environment = defineEnvironment({
    id: "waitbox",
    title: "Wait box",
    runtime: "kiosk",
    attributes: { role: { weight: 10, showToModel: true }, text: { weight: 24, showToModel: true, modelFormat: "quoted" } },
    identity: { idFrom: ["role", "text"] },
    actions: {
      press: { description: "Press a button.", params: z.object({ target: environmentNodeId() }) },
      wait_for_text: { description: "Wait until the expected text appears.", params: z.object({ text: z.string() }) },
      poll_state: { description: "Poll state during transition.", params: z.object({}), allowUnsettled: true } as EnvironmentAction,
      await_signal: { description: "Await signal while settling.", params: z.object({}), category: "wait" } as EnvironmentAction
    },
    guidance: { instructions: "Operate the box." }
  });

  const client = fakeKioskClient("waitbox");
  const commands: string[] = [];
  let nextAfterWait: EnvironmentView = view(true, "Loaded");
  client.execute = async (_sessionId, command) => {
    commands.push(command.actionType);
    return {
      status: "answered",
      result: readClientGatewayActionResult({
        commandId: "cmd",
        status: "succeeded",
        payload: { view: nextAfterWait as unknown as JsonObject }
      }).result
    };
  };

  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  const dispatch = createEnvironmentDispatcher({ environment, rules, names, store, port: client });
  const context: EnvironmentCallContext = {
    environment,
    names,
    rules,
    store,
    port: client,
    views: new EnvironmentRunViews(rules),
    dispatch
  };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(environment));
  const pressTarget = environmentNodeIdentityRecord(rules, view(true).nodes[0]!) as unknown as JsonObject;
  const runLive = (node: string, parameters: JsonObject, replay?: "step") =>
    runtime.executeTool({
      ...SCOPE,
      callId: `call.${node}.${replay ?? "live"}`,
      toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
      value: { node, parameters, consequences: [], ...(replay ? { replay } : {}) },
      permission: async () => ({ permitted: true }),
      admitAct: async () => ({ admitted: true })
    }) as Promise<AutomationStudioLlmEvidenceToolExecutionResult>;

  return {
    client,
    commands,
    dispatch,
    pressTarget,
    runLive,
    setNextAfterWait: (next: EnvironmentView) => {
      nextAfterWait = next;
    }
  };
}

describe("unsettled wait action exemption", () => {
  it("still refuses ordinary non-wait actions with environment.view_not_settled while permitting wait actions", async () => {
    const box = setup();
    box.client.sendView(view(false, "Loading"));

    const opened = await box.runLive("waitbox.wait_for_text", { text: "Loaded" });
    expect(opened.resultCode).toBe("waitbox.wait_for_text.done");
    expect(opened.effectApplied).toBe(true);

    box.client.sendView(view(false, "Loading"));
    const polled = await box.runLive("waitbox.poll_state", {});
    expect(polled.resultCode).toBe("waitbox.poll_state.done");
    expect(polled.effectApplied).toBe(true);

    box.client.sendView(view(false, "Loading"));
    const awaited = await box.runLive("waitbox.await_signal", {});
    expect(awaited.resultCode).toBe("waitbox.await_signal.done");
    expect(awaited.effectApplied).toBe(true);

    box.client.sendView(view(false, "Loading"));
    const matched = await box.runLive("waitbox.wait_for_text", { text: "Loaded" }, "step");
    expect(matched.resultCode).toBe("core.replay.replayed");
    expect(matched.effectApplied).toBe(true);

    box.client.sendView(view(false, "Loading"));
    const dispatchedWait = await box.dispatch({ outputId: "waitbox.wait_for_text", parameters: { text: "Loaded" }, consequences: [] });
    expect(dispatchedWait.status).toBe("succeeded");

    box.client.sendView(view(false, "Loading"));
    const dispatchedPress = await box.dispatch({ outputId: "waitbox.press", parameters: { target: box.pressTarget }, consequences: [] });
    expect(dispatchedPress).toMatchObject({ status: "failed", failure: { code: "environment.view_not_settled" } });

    const replayedPress = await box.runLive("waitbox.press", { target: box.pressTarget }, "step");
    expect(replayedPress).toMatchObject({ resultCode: "core.replay.failed", effectApplied: false, failure: { code: "environment.view_not_settled" } });
  }, 30_000);

  it("treats wait actions that succeed on an already-settled unchanged view as done rather than no_effect", async () => {
    const box = setup();
    const alreadyReady = view(true, "Loaded");
    box.client.sendView(alreadyReady);
    box.setNextAfterWait(alreadyReady);

    const waited = await box.runLive("waitbox.wait_for_text", { text: "Loaded" });
    expect(waited.resultCode).toBe("waitbox.wait_for_text.done");
    expect(waited.effectApplied).toBe(true);
    expect(box.commands).toEqual(["waitbox.wait_for_text"]);
  });
});
