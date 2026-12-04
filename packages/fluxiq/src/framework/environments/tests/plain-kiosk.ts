// A kiosk whose environment says nothing of what its actions last, so whether
// a call lasts is only what its caller declared; and the four ways Core makes
// one of its calls, each with the act record it is kept on.

import { defineEnvironment, environmentNodeId, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayReconcileAnswer, ClientGatewayReportedActionResult } from "@fluxiq/contracts/client-gateway";
import { z } from "@fluxiq/sdk";
import { readClientGatewayActionResult } from "../../../client-gateway/service/index.ts";
import { clientGatewayReconciledResult } from "../../../client-gateway/service/command-reconcile/index.ts";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { runAutomationStudioGraph } from "../../../engine/automation/index.ts";
import { IoRegistry } from "../../../io/index.ts";
import { AutomationStudioAttemptActRecord, automationStudioAttemptActGate } from "../../../runtime/answer-first/act-record/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { RuntimeService } from "../../../runtime/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmActAdmission, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../runtime/llm/index.ts";
import { createIoPolicyEffectDispatcher, createRuntimePolicyEffectDispatcher } from "../../automation-service/index.ts";
import { automationStudioAnswerFirstRunActGate } from "../../automation-service/service/answer-first/run-acts/index.ts";
import { environmentRuntimeAdapter } from "../adapter/index.ts";
import type { EnvironmentClientCommand, EnvironmentClientOutcome } from "../client/index.ts";
import { createEnvironmentDispatcher, environmentStepMetadata, type EnvironmentDispatchOutcome } from "../dispatch/index.ts";
import { environmentDomainIo } from "../domain/index.ts";
import { EnvironmentRunViews, environmentEvidenceRuntime, environmentSystemInstructions, settledEnvironmentDispatch, type EnvironmentCallContext } from "../evidence/index.ts";
import { environmentNames } from "../names/index.ts";
import { environmentNodeRuntime } from "../nodes/index.ts";
import { EnvironmentViewStore } from "../views/index.ts";
import { fakeKioskClient } from "./fake-client.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };

const plainKiosk = defineEnvironment({
  id: "kiosk",
  title: "Ticket kiosk",
  runtime: "kiosk",
  attributes: { role: { weight: 10, showToModel: true }, text: { weight: 24, showToModel: true, modelFormat: "quoted" } },
  identity: { idFrom: ["role", "text"] },
  actions: {
    press: { description: "Press a control.", params: z.object({ target: environmentNodeId() }) },
    list: { description: "List the tickets.", params: z.object({}), returns: "data" }
  },
  guidance: { instructions: "Press a control by its id." }
});

/** What the client's answer to a command comes to; `show` is its screen, sent before the answer. */
export type PlainKioskAnswer = (command: EnvironmentClientCommand, show: (view: EnvironmentView) => void) => EnvironmentClientOutcome;

/** A client's answer as Core's gateway hands it on. */
export function reported(answer: Omit<ClientGatewayReportedActionResult, "commandId">): PlainKioskAnswer {
  return (command) => ({ status: "answered", result: readClientGatewayActionResult({ commandId: "command", ...answer }, command.lasting).result });
}

/** A command whose answer never came, as Core's gateway settles it by what its client said when asked. */
export function asked(answer: Omit<ClientGatewayReconcileAnswer, "commandId"> | undefined): PlainKioskAnswer {
  return (command) => ({ status: "answered", result: clientGatewayReconciledResult("command", answer && { commandId: "command", ...answer }, 1_000, command.lasting) });
}

/** A client that did it, and whose screen says so. */
export const done: PlainKioskAnswer = reported({ status: "succeeded", payload: { view: plainScreen("Saved") as unknown as JsonObject } });

export function plainScreen(says = "Ready"): EnvironmentView {
  return { settled: true, nodes: [{ ref: "r-save", attributes: { role: "button", text: "Save" }, actions: ["press"] }, { ref: "r-says", attributes: { role: "note", text: says } }] };
}

/** One way Core makes a call: what it came to, how often it was sent, and what is on the record of it. */
export type PlainKioskCall = { sent: readonly EnvironmentClientCommand[]; states: readonly string[]; said: string; live?: AutomationStudioLlmEvidenceToolExecutionResult; outcome?: EnvironmentDispatchOutcome };
export type PlainKioskPath = "live" | "replay" | "io" | "runtime";

/** The kiosk over a client that answers with these, in order, then with the last of them. */
export function plainKioskContext(answers: readonly PlainKioskAnswer[], extra: Partial<EnvironmentCallContext> = {}) {
  const client = fakeKioskClient();
  const sent: EnvironmentClientCommand[] = [];
  client.execute = async (_sessionId, command) => {
    sent.push(structuredClone(command));
    return answers[Math.min(sent.length, answers.length) - 1]!(command, (view) => client.sendView(view));
  };
  const names = environmentNames(plainKiosk);
  const rules = environmentNodeRules(plainKiosk);
  const store = new EnvironmentViewStore(plainKiosk, names, client);
  store.listen();
  client.sendView(plainScreen());
  const context: EnvironmentCallContext = { environment: plainKiosk, names, rules, store, port: client, views: new EnvironmentRunViews(rules), dispatch: createEnvironmentDispatcher({ environment: plainKiosk, rules, names, store, port: client, captures: extra.captures }), ...extra };
  return { context, sent };
}

/** The saved form of a call of this action: its target as a step keeps it. */
export function savedParameters(context: Pick<EnvironmentCallContext, "rules">, action: "press" | "list"): JsonObject {
  return action === "list" ? {} : { target: environmentNodeIdentityRecord(context.rules, plainScreen().nodes[0]!) as unknown as JsonObject };
}

/** Makes one call of the action by this path, its caller declaring these consequences. */
export async function makeCall(path: PlainKioskPath, action: "press" | "list", declared: readonly string[], answers: readonly PlainKioskAnswer[], extra: Partial<EnvironmentCallContext> = {}): Promise<PlainKioskCall> {
  const { context, sent } = plainKioskContext(answers, extra);
  const record = new AutomationStudioAttemptActRecord();
  const node = `kiosk.${action}`;
  const states = () => record.acts().map(({ state }) => state);
  if (path === "live" || path === "replay") {
    const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
    const call = automationStudioAttemptActGate({
      record,
      admitsAtSend: (given) => runtime.admitsActsAtSend!(given),
      executeTool: async (given: { callId: string; toolId: string; value: JsonObject }, admitAct?: AutomationStudioLlmActAdmission) => await runtime.executeTool({ ...SCOPE, ...given, permission: async () => ({ permitted: true }), ...(admitAct ? { admitAct } : {}) })
    });
    const opened = (await call({ callId: "initial.core.show_more", toolId: "core.show_more", value: {} })) as AutomationStudioLlmEvidenceToolExecutionResult;
    const id = /\[(n[a-z0-9]+)\]/u.exec(String((opened.evidence as JsonObject).view).split("\n").find((line) => line.includes('"Save"')) ?? "")?.[1];
    const parameters: JsonObject = path === "replay" ? savedParameters(context, action) : action === "press" ? { target: id! } : {};
    const value: JsonObject = { node, parameters, consequences: [...declared], ...(path === "replay" ? { replay: "step" } : {}) };
    const answer = (await call({ callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value })) as AutomationStudioLlmEvidenceToolExecutionResult;
    return { sent, states: states(), said: answer.resultCode ?? "", live: answer };
  }
  const nodes = environmentNodeRuntime(context.environment, context.rules, context.names);
  const io = new IoRegistry();
  const dispatch = settledEnvironmentDispatch(context);
  io.register(environmentDomainIo({ environment: context.environment, rules: context.rules, names: context.names, store: context.store, dispatch }));
  const service = new RuntimeService();
  service.registerAdapter(environmentRuntimeAdapter(context.environment, context.names, dispatch));
  const effectDispatcher = path === "io" ? createIoPolicyEffectDispatcher(io, "kiosk") : createRuntimePolicyEffectDispatcher(io, "kiosk", service);
  const edge = (id: string, sourceNodeId: string, sourcePortId: string, targetNodeId: string) => ({ id, sourceNodeId, sourcePortId, targetNodeId, targetPortId: "in" });
  const metadata = { ...environmentStepMetadata([...declared]), declaredConsequences: [...declared] as JsonValue } as JsonObject;
  const trace = await runAutomationStudioGraph(
    {
      flowId: "flow.saved", ownerId: "flow.saved",
      nodes: [{ id: "start", definitionId: "builtin.control.start" }, { id: "act", definitionId: node, parameterValues: savedParameters(context, action), metadata }, { id: "end", definitionId: "builtin.control.end" }],
      edges: [edge("1", "start", "success", "act"), edge("2", "act", "success", "end")]
    },
    automationStudioAnswerFirstRunActGate({ inputs: {}, effectDispatcher, nativeNodeExecutor: async ({ node: at, inputs, signal, hostContext }) => await nodes.execute(at, inputs, signal, hostContext) }, { record, settle: true })
  );
  return { sent, states: states(), said: trace.status };
}
