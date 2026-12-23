// Live environment node calls: repeatable actions on an unchanged view, runtime
// isRepeatableAction binding, and action timeout precedence.
import { describe, expect, it } from "vitest";
import { defineEnvironment, environmentNodeId, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import { z } from "@fluxiq/sdk";
import type { JsonObject } from "../../../../../core/index.ts";
import { environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { runWithAutomationStudioRunOverrides } from "../../../../../runtime/run-overrides/index.ts";
import { runWithAutomationStudioRunSettings } from "../../../../../runtime/run-settings/index.ts";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { fakeKioskClient } from "../../../tests/fake-client.ts";
import { EnvironmentViewStore } from "../../../views/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions, EnvironmentRunViews } from "../../index.ts";

const SCOPE = { projectId: "project.panel", flowId: "flow.panel" };

function panelHarness() {
  const environment = defineEnvironment({
    id: "panel",
    title: "Control panel",
    runtime: "panel",
    attributes: { role: { weight: 10, showToModel: true }, text: { showToModel: true, modelFormat: "quoted" } },
    identity: { idFrom: ["role", "text"] },
    actions: {
      nudge: {
        description: "Nudge a control repeatedly.",
        params: z.object({ target: environmentNodeId() }),
        repeatable: true
      },
      slow: {
        description: "Run a slow action with its own timeout.",
        params: z.object({ target: environmentNodeId() }),
        timeoutMs: 90_000
      },
      tap: {
        description: "Tap a control.",
        params: z.object({ target: environmentNodeId() })
      }
    },
    guidance: { instructions: "Use panel controls." },
    words: { view: "screen", node: "control" }
  });
  const client = fakeKioskClient("panel");
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  const views = new EnvironmentRunViews(rules);
  const base = { environment, rules, names, store, views, port: client };
  const context = { ...base, dispatch: createEnvironmentDispatcher(base) };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(environment));
  const view: EnvironmentView = {
    settled: true,
    nodes: [{ ref: "r-btn", attributes: { role: "button", text: "Go" }, actions: ["nudge", "slow", "tap"] }]
  };
  client.sendView(view);
  const exec = async (toolId: string, value: JsonObject, callId: string) =>
    (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission: async () => ({ permitted: true }) })) as AutomationStudioLlmEvidenceToolExecutionResult & { evidence: JsonObject };
  return { client, runtime, view, exec };
}

function idOfGo(answer: AutomationStudioLlmEvidenceToolExecutionResult & { evidence: JsonObject }): string {
  const text = String(answer.evidence.view);
  const id = /\[(n[a-z0-9]+)\]/u.exec(text.split("\n").find((line) => line.includes('"Go"')) ?? "")?.[1];
  if (!id) throw new Error(`missing id in:\n${text}`);
  return id;
}

describe("live-call repeatable actions and timeout precedence", () => {
  it("exposes isRepeatableAction on the evidence runtime binding", () => {
    const { runtime } = panelHarness();
    expect(runtime.isRepeatableAction?.({ toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: "panel.nudge" } })).toBe(true);
    expect(runtime.isRepeatableAction?.({ toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: "panel.tap" } })).toBe(false);
    expect(runtime.isRepeatableAction?.({ toolId: "core.show_more", value: {} })).toBe(false);
  });

  it("treats a client-succeeded repeatable action on an unchanged view as done without no_effect refusal", async () => {
    const { client, view, exec } = panelHarness();
    const goId = idOfGo(await exec("core.show_more", {}, "initial.core.show_more"));
    client.execute = async (_session, command) => {
      client.commands.push(structuredClone(command));
      return { status: "answered", result: { commandId: "cmd-1", status: "succeeded", payload: { view: view as unknown as JsonObject } } };
    };
    const result = await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.nudge", parameters: { target: goId } }, "call.1");
    expect(result).toMatchObject({ resultCode: "panel.nudge.done", effectApplied: true, draft: { proposes: true } });
    expect(result.evidence.ok).not.toBe(false);
    expect(result.evidence.note).toBeUndefined();
    expect(client.commands).toHaveLength(1);

    // Replay of a repeatable action on an unchanged view also succeeds without no_effect refusal.
    const savedTarget = { attributes: { role: "button", text: "Go" } };
    const replayed = await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.nudge", parameters: { target: savedTarget }, replay: "step" }, "replay.1");
    expect(replayed).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(replayed.evidence.ok).not.toBe(false);
    expect(client.commands).toHaveLength(2);

    // Explicit failure from the client on a repeatable action still fails normally.
    client.execute = async (_session, command) => {
      client.commands.push(structuredClone(command));
      return { status: "answered", result: { commandId: "cmd-2", status: "failed", error: "panel.nudge.denied" } };
    };
    const failed = await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.nudge", parameters: { target: goId } }, "call.2");
    expect(failed.effectApplied).toBe(false);
    expect(failed.evidence.ok).toBe(false);
  });

  it("applies action.timeoutMs > explicit deadlines.actionTimeoutMs > runOverrides.deadlines.actionTimeoutMs > undefined", async () => {
    const { client, view, exec } = panelHarness();
    const goId = idOfGo(await exec("core.show_more", {}, "initial.core.show_more"));
    const afterView: EnvironmentView = {
      settled: true,
      nodes: [{ ref: "r-btn", attributes: { role: "button", text: "Go" }, actions: ["nudge", "slow", "tap"] }, { ref: "r-done", attributes: { role: "status", text: "Updated" } }]
    };
    client.execute = async (_session, command) => {
      client.commands.push(structuredClone(command));
      return { status: "answered", result: { commandId: "cmd", status: "succeeded", payload: { view: afterView as unknown as JsonObject } } };
    };

    // Unset everywhere -> timeoutMs omitted.
    await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.tap", parameters: { target: goId } }, "call.unset");
    expect("timeoutMs" in client.commands.at(-1)!).toBe(false);

    // Reset view and test runOverrides fallback when setting is default.
    client.sendView(view);
    const id2 = idOfGo(await exec("core.show_more", {}, "initial.core.show_more"));
    const defaultOnly: ResolvedSettings = { "deadlines.actionTimeoutMs": { value: 30_000, setBy: "default" } };
    await runWithAutomationStudioRunSettings(defaultOnly, async () => {
      await runWithAutomationStudioRunOverrides({ deadlines: { actionTimeoutMs: 41_000 } }, async () => {
        await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.tap", parameters: { target: id2 } }, "call.override");
      });
    });
    expect(client.commands.at(-1)?.timeoutMs).toBe(41_000);

    // Explicit setting beats runOverrides.
    client.sendView(view);
    const id3 = idOfGo(await exec("core.show_more", {}, "initial.core.show_more"));
    const explicit: ResolvedSettings = { "deadlines.actionTimeoutMs": { value: 62_000, setBy: "run" } };
    await runWithAutomationStudioRunSettings(explicit, async () => {
      await runWithAutomationStudioRunOverrides({ deadlines: { actionTimeoutMs: 41_000 } }, async () => {
        await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.tap", parameters: { target: id3 } }, "call.setting");
      });
    });
    expect(client.commands.at(-1)?.timeoutMs).toBe(62_000);

    // action.timeoutMs beats explicit setting and runOverrides.
    client.sendView(view);
    const id4 = idOfGo(await exec("core.show_more", {}, "initial.core.show_more"));
    await runWithAutomationStudioRunSettings(explicit, async () => {
      await runWithAutomationStudioRunOverrides({ deadlines: { actionTimeoutMs: 41_000 } }, async () => {
        await exec(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "panel.slow", parameters: { target: id4 } }, "call.action");
      });
    });
    expect(client.commands.at(-1)?.timeoutMs).toBe(90_000);
  });
});
