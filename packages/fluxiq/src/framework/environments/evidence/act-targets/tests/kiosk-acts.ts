// The act record of one kiosk task, gated over the kiosk's own evidence runtime as an attempt gates it
// (`service/answer-first/attempt/call-chain.ts`): the model's calls by id, and a Flow's saved steps by their records.

import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioAttemptActGate, AutomationStudioAttemptActRecord, type AutomationStudioAttemptActRecordData } from "../../../../../runtime/answer-first/act-record/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmActAdmission, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { createEnvironmentDispatcher } from "../../../dispatch/index.ts";
import { environmentNames } from "../../../names/index.ts";
import { fakeKioskClient } from "../../../tests/fake-client.ts";
import { kioskEnvironment, kioskNode } from "../../../tests/made-up-environment.ts";
import { EnvironmentViewStore } from "../../../views/index.ts";
import { environmentEvidenceRuntime, EnvironmentRunViews, environmentSystemInstructions } from "../../index.ts";

export const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };

/** A list of tickets, each with its own Add; `places` says which place each stands in, and `status` what its row says beside its title. */
export function ticketRows(titles: readonly string[], over: { places?: readonly number[]; status?: Readonly<Record<string, string>> } = {}): EnvironmentView {
  return {
    settled: true,
    nodes: [kioskNode("r-tickets", { role: "list", text: "Tickets", path: "screen/tickets" }, [], {
      children: titles.map((title, index) => {
        const at = over.places?.[index] ?? index;
        const status = over.status?.[title];
        const children: EnvironmentNode[] = [
          kioskNode(`r-title-${title}`, { role: "label", text: title, path: `screen/tickets/${at}/title` }),
          ...(status === undefined ? [] : [kioskNode(`r-status-${title}`, { role: "label", text: status, path: `screen/tickets/${at}/status` })]),
          kioskNode(`r-add-${title}`, { role: "button", text: "Add", path: `screen/tickets/${at}/add`, area: { x: 300, y: 40 * at, width: 60, height: 30 } }, ["tap", "pay"])
        ];
        return kioskNode(`r-row-${title}`, { role: "row", path: `screen/tickets/${at}` }, [], { children });
      })
    })]
  };
}

function contextOf(environment: Environment) {
  const client = fakeKioskClient();
  const names = environmentNames(environment);
  const rules = environmentNodeRules(environment);
  const store = new EnvironmentViewStore(environment, names, client);
  store.listen();
  return { environment, rules, names, store, port: client, views: new EnvironmentRunViews(rules), client, dispatch: createEnvironmentDispatcher({ environment, rules, names, store, port: client }) };
}

/** One task on the kiosk, its record seeded with what an earlier attempt left; `environment`, a kiosk that does more. */
export function kioskTask(view: EnvironmentView, seed?: AutomationStudioAttemptActRecordData, environment: Environment = kioskEnvironment) {
  const context = contextOf(environment);
  const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
  context.client.sendView(view);
  const targets = runtime.actTargets!(SCOPE);
  const record = new AutomationStudioAttemptActRecord({ ...(seed ? { seed } : {}), targets });
  let calls = 0;
  const gated = automationStudioAttemptActGate({
    record,
    admitsAtSend: (call) => runtime.admitsActsAtSend!(call),
    executeTool: async (call: { callId: string; toolId: string; value: JsonObject }, admitAct?: AutomationStudioLlmActAdmission) => (await runtime.executeTool({ ...SCOPE, ...call, permission: async () => ({ permitted: true }), ...(admitAct ? { admitAct } : {}) })) as AutomationStudioLlmEvidenceToolExecutionResult,
    foresee: ({ toolId, value }) => {
      const said = runtime.describeCall!({ ...SCOPE, toolId, value });
      return said ? { ...(said.target === undefined ? {} : { words: said.target }), ...(said.wouldRunWith === undefined ? {} : { parameters: said.wouldRunWith as JsonObject }) } : undefined;
    }
  });
  let shown = "";
  const run = async (toolId: string, value: JsonObject, callId = `call.${(calls += 1)}`) => {
    const answer = await gated({ callId, toolId, value }) as AutomationStudioLlmEvidenceToolExecutionResult;
    const seen = (answer.evidence as JsonObject).view;
    if (typeof seen === "string") shown = seen;
    return answer;
  };
  const open = () => run("core.show_more", {}, `initial.core.show_more.${(calls += 1)}`);
  /** The id the newest view gave the `nth` line holding `words`. */
  const id = (words: string, nth = 0): string => {
    const line = shown.split("\n").filter((each) => each.includes(words))[nth];
    const found = /\[(n[a-z0-9]+)\]/u.exec(line ?? "")?.[1];
    if (!found) throw new Error(`no id for ${words} in:\n${shown}`);
    return found;
  };
  const act = (action: string, parameters: JsonObject, consequences: string[] = []) => run(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: `kiosk.${action}`, parameters, consequences });
  return { context, record, targets, run, open, id, act, sent: () => context.client.commands.length };
}
