// The kiosk with a person at it: a model's calls and Core's test, through the
// environment's own evidence runtime, against a client that answers late, loses
// answers, refuses for now, needs a person, or ticks by itself.

import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { environmentNodeIdentityRecord, environmentViewNodes } from "../../../../../runtime/environment-nodes/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions, type EnvironmentCallContext } from "../../index.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { paymentScreen } from "../../../tests/made-up-environment.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };

/** What one call came back with: its result, and its evidence as an object. */
export type BusyKioskAnswer = AutomationStudioLlmEvidenceToolExecutionResult & { evidence: JsonObject };

/** The payment screen without its PIN's value, with a seconds line and the changes given, by ref. */
export function busyScreen(over: { seconds?: number; settled?: boolean; change?: Record<string, (node: EnvironmentNode) => EnvironmentNode | undefined> } = {}): EnvironmentView {
  const edit = (nodes: readonly EnvironmentNode[]): EnvironmentNode[] => nodes.flatMap((node) => {
    const { pin: _pin, ...attributes } = node.attributes;
    const held: EnvironmentNode = { ...node, attributes, ...(node.children ? { children: edit(node.children) } : {}) };
    const change = over.change?.[node.ref];
    return change === undefined ? [held] : change(held) ?? [];
  });
  const screen = paymentScreen({ settled: over.settled ?? true });
  return { ...screen, nodes: edit([...screen.nodes, { ref: "r-clock", attributes: { role: "note", text: `Screen closes in ${over.seconds ?? 60}`, handle: "clock", path: "screen/clock" } }]) };
}

/** `change` for one ref: the node with these attributes put over its own. */
export function reads(attributes: EnvironmentNode["attributes"]): (node: EnvironmentNode) => EnvironmentNode {
  return (node) => ({ ...node, attributes: { ...node.attributes, ...attributes } });
}

export function busyKiosk(extra: Partial<EnvironmentCallContext> = {}) {
  const { client, ...base } = { ...kioskContext(), ...extra };
  const context = { ...base, dispatch: extra.dispatch ?? createEnvironmentDispatcher(base) };
  const asked: string[][] = [];
  const permission: AutomationStudioActionPermissionCheck = async (declaration) => {
    asked.push([...declaration.consequences]);
    return { permitted: true };
  };
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  let calls = 0;
  const call = async (toolId: string, value: JsonObject, callId: string): Promise<BusyKioskAnswer> => (await runtime.executeTool({ ...SCOPE, callId, toolId, value, permission })) as BusyKioskAnswer;
  return {
    context,
    client,
    asked,
    open: () => call("core.show_more", {}, "initial.core.show_more"),
    more: (value: JsonObject) => call("core.show_more", value, `more.${calls += 1}`),
    run: (node: string, parameters: JsonObject) => call(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node, parameters, consequences: [] }, `call.${calls += 1}`),
    replay: (node: string, parameters: JsonObject) => call(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node, parameters, consequences: [], replay: "step" }, `replay.${calls += 1}`),
    /** Answers the next commands with these, in order, then with the last of them. */
    answers(...outcomes: Array<() => EnvironmentClientOutcome>) {
      let sent = 0;
      client.execute = async (_sessionId, command) => {
        client.commands.push(structuredClone(command));
        sent += 1;
        return outcomes[Math.min(sent, outcomes.length) - 1]!();
      };
    }
  };
}

/** The id a shown line with these words stands under. */
export function idOn(answer: BusyKioskAnswer, words: string): string {
  const view = String(answer.evidence.view);
  const id = /\[(n[a-z0-9]+)\]/u.exec(view.split("\n").find((line) => line.includes(words)) ?? "")?.[1];
  if (!id) throw new Error(`no id for ${words} in:\n${view}`);
  return id;
}

/** A control of the screen as a saved step holds it. */
export function savedOn(context: Pick<EnvironmentCallContext, "rules">, text: string): JsonObject {
  return environmentNodeIdentityRecord(context.rules, environmentViewNodes(busyScreen()).find((node) => node.attributes.text === text)!) as unknown as JsonObject;
}

/** A client's answer, done, with this view. */
export function done(view?: EnvironmentView, data?: JsonObject | JsonObject[]): EnvironmentClientOutcome {
  return { status: "answered", result: { commandId: "command", status: "succeeded", payload: { ...(view === undefined ? {} : { view: view as unknown as JsonObject }), ...(data === undefined ? {} : { data }) } } };
}
