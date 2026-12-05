// A made-up environment for what an action declares and where it is offered: a
// bank of parcel lockers with a screen. A press does whatever the machine decides,
// so it must be declared; entering a code must be only when it submits; a panel is
// inspected wherever it stands. Nothing here belongs to any other environment.

import { defineEnvironment, environmentNodeId, type Environment, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { fakeKioskClient } from "../../../tests/fake-client.ts";
import { EnvironmentViewStore } from "../../../views/index.ts";
import { environmentEvidenceRuntime, EnvironmentRunViews, environmentSystemInstructions, type EnvironmentCallContext } from "../../index.ts";

export const lockerEnvironment = defineEnvironment({
  id: "lockers",
  title: "Parcel lockers",
  runtime: "lockers",
  attributes: {
    kind: { weight: 10, compare: "loose", showToModel: true, modelFormat: "value" },
    label: { weight: 24, showToModel: true, modelFormat: "quoted" },
    held: { showToModel: true, state: true },
    chosen: { showToModel: true, modelFormat: "flag", state: "chosen" },
    open: { showToModel: true, modelFormat: "flag", state: true },
    slot: { weight: 26, compare: "exact", showToModel: false },
    path: { weight: 13, compare: "path", showToModel: false },
    code: { showToModel: false }
  },
  identity: { idFrom: ["kind", "label"] },
  actions: {
    press: { description: "Press a control.", params: z.object({ target: environmentNodeId() }), consequences: "declared" },
    enter: { description: "Enter a code, and submit it when asked.", params: z.object({ target: environmentNodeId(), text: z.string(), submit: z.boolean().optional() }), consequences: { declaredWhen: "submit" } },
    inspect: { description: "Read what a panel says.", params: z.object({ target: environmentNodeId() }), returns: "data", offeredOn: "shown", reads: ["label"] },
    totals: { description: "Read what a panel says, where it offers that.", params: z.object({ target: environmentNodeId() }), returns: "data" },
    go: { description: "Go to a screen.", params: z.object({ screen: z.string() }) }
  },
  trace: { viewMove: (call) => (call.action === "go" ? "absolute" : undefined) },
  scope: { atStart: (view, start) => view.context?.screen === start },
  guidance: { instructions: "The lockers show one screen at a time." },
  words: { view: "screen", node: "control" }
});

export function lockerNode(ref: string, attributes: EnvironmentNode["attributes"], actions: readonly string[] = [], extra: Pick<EnvironmentNode, "secret" | "children" | "hidden"> = {}): EnvironmentNode {
  return { ref, attributes, ...(actions.length > 0 ? { actions } : {}), ...extra };
}

/** The main screen: a status panel that lists no action, a Release control, a code field and two parcels, each with its own Collect. */
export function lockerScreen(over: { screen?: string; status?: string; held?: number; chosen?: boolean; extra?: readonly EnvironmentNode[] } = {}): EnvironmentView {
  return {
    settled: true,
    context: { screen: over.screen ?? "main" },
    nodes: [
      lockerNode("r-status", { kind: "panel", label: over.status ?? "Waiting: 3 parcels", path: "screen/status", code: "staff-77" }),
      lockerNode("r-basket", { kind: "badge", label: "Basket", held: over.held ?? 2, path: "screen/basket" }),
      lockerNode("r-release", { kind: "button", label: "Release", slot: "release", path: "screen/release" }, ["press"]),
      lockerNode("r-express", { kind: "option", label: "Express", slot: "express", path: "screen/express", chosen: over.chosen ?? false }, ["press"]),
      lockerNode("r-code", { kind: "field", label: "Code", slot: "code", path: "screen/code" }, ["enter"]),
      lockerNode("r-parcels", { kind: "list", label: "Parcels", path: "screen/parcels" }, [], { children: ["Lamp", "Kettle"].map((name, at) => lockerNode(`r-parcel-${at}`, { kind: "row", label: name, path: `screen/parcels/${at}` }, [], {
        children: [lockerNode(`r-collect-${at}`, { kind: "button", label: "Collect", path: `screen/parcels/${at}/collect` }, ["press"])]
      })) }),
      ...(over.extra ?? [])
    ]
  };
}

const SCOPE = { projectId: "project.lockers", flowId: "flow.lockers" };

/** The environment's compiled parts over a fake client, its evidence runtime, and a run of one of its calls. */
export function lockers(environment: Environment = lockerEnvironment) {
  const client = fakeKioskClient("lockers");
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  const context: EnvironmentCallContext = { environment, rules, names, store, port: client, views: new EnvironmentRunViews(rules), dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port: client }) };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(environment));
  const asked: string[][] = [];
  const permission: AutomationStudioActionPermissionCheck = async (declaration) => {
    asked.push([...declaration.consequences]);
    return { permitted: true };
  };
  const look = async (): Promise<string> => {
    const opened = (await runtime.executeTool({ ...SCOPE, callId: "initial.core.show_more", toolId: "core.show_more", value: {}, permission })) as AutomationStudioLlmEvidenceToolExecutionResult;
    return String((opened.evidence as JsonObject).view);
  };
  const idOf = (view: string, words: string): string => {
    const id = /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")?.[1];
    if (id === undefined) throw new Error(`no id for ${words} in ${view}`);
    return id;
  };
  const run = async (action: string, parameters: JsonObject, extra: Record<string, JsonValue> = {}, startLocation?: string) => (await runtime.executeTool({
    ...SCOPE, callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: `lockers.${action}`, parameters, ...extra }, permission, ...(startLocation === undefined ? {} : { startLocation })
  })) as AutomationStudioLlmEvidenceToolExecutionResult;
  const plan = (action: string, parameters: JsonObject, declared?: readonly ("send_or_publish" | "move_money")[]) => runtime.resolvePlanNodeParameters!({ ...SCOPE, nodeDefinitionId: `lockers.${action}`, parameters, permission, ...(declared === undefined ? {} : { declaredConsequences: declared }) });
  const record = (view: EnvironmentView, ref: string): JsonObject => {
    const find = (nodes: readonly EnvironmentNode[]): EnvironmentNode | undefined => nodes.flatMap((node) => [node, ...[find(node.children ?? [])].flatMap((each) => each ?? [])]).find((node) => node.ref === ref);
    return environmentNodeIdentityRecord(rules, find(view.nodes)!) as unknown as JsonObject;
  };
  return { client, context, runtime, asked, look, idOf, run, plan, record };
}
