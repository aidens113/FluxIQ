// The FluxNode run a chat task is (t1114 I-5): one spec synthesized server side from the person's turn, and the
// run context that carries what only the chat knows. Nothing here asks a model.
//
// - **spec**: named `chat.<40 hex of the words key>` (`./name.ts`); its goal is the message as the person wrote
//   it, with braces doubled so nothing in it reads as an input; its runtime is the one the environment serving the
//   person's project names (`./environments.ts`), never one Core picks; it starts where the person had open; its scope is
//   the lasting acts the reading declared (`./act-classes.ts`). No outputs and no check: the judge decides, as it
//   did for the chat. **No `sites`**: Core treats a target's address as opaque (the structure audit's
//   `automation-address-parsing`; t1114 D2 adds no web logic to Core), so it does not read a host out of the start.
//   An absent `sites` restricts nothing, and a run that asks at start holds no site limit anyway
//   (`service/fluxnode/caller-options.ts`: its caller options carry no standing scope).
// - **context**: the person's own project as the Flow's home, the thread (so the attempt is read back there), the
//   one permission question at start, the task keyed by its words (so a Flow the chat saved replays with no model
//   call), an attached recording as evidence, the declared data processing, what reading the message cost, the
//   turn's humanness, and the paired client the person is using.
//
// The request is parsed by the contract before it is sent, so what reaches the service is exactly what an HTTP
// caller's parsed body would be (its start checked as the runtime's start there), and a message the contract
// cannot carry is said, never sent half-made.

import { parseFluxNodeRunRequest, type FluxNodeRunContext, type FluxNodeRunFlow, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioFlowTaskProcessing } from "../../flow-authoring/draft/index.ts";
import { automationStudioConversationFluxNodeActs } from "./act-classes.ts";
import { automationStudioConversationFluxNodeName } from "./name.ts";

/**
 * What a run request is made from: the turn's context. A press on a task's answer card (Run again, Carry on)
 * names no thread, so it notes none, and has no reading of a message behind it. `clientSessionId` is the paired
 * client the person is using (`../commands/caller.ts`), absent for the panel.
 */
export type AutomationStudioConversationFluxNodeRunSource = {
  projectId: string;
  /** The runtime of the environment serving the project (`./environments.ts`); a spec cannot be made without one. */
  runtime?: string | undefined;
  conversationId?: string | undefined;
  clientSessionId?: string | undefined;
  attachedRecordingId?: string | undefined;
  interpretationCostUsd?: number | undefined;
  interpretationCalls?: number | undefined;
  taskActs?: string[] | undefined;
  taskProcessing?: AutomationStudioFlowTaskProcessing | undefined;
  humanness?: number | undefined;
};

/** The run context of a chat turn (I-5), the same whether the run is started by its spec or by name. */
export function automationStudioConversationFluxNodeRunContext(source: AutomationStudioConversationFluxNodeRunSource): FluxNodeRunContext {
  return {
    home: { projectId: source.projectId },
    ...(source.conversationId ? { conversationId: source.conversationId } : {}),
    confirmActs: "at_start",
    taskIdentity: "words",
    ...(source.attachedRecordingId ? { evidence: { recordingIds: [source.attachedRecordingId] } } : {}),
    ...(source.taskProcessing === undefined ? {} : { processing: source.taskProcessing }),
    ...(source.interpretationCostUsd === undefined ? {} : { interpretationSpend: { usd: source.interpretationCostUsd, calls: source.interpretationCalls ?? 0 } }),
    ...(source.humanness === undefined ? {} : { humanness: source.humanness }),
    ...(source.clientSessionId ? { clientSessionId: source.clientSessionId } : {})
  };
}

/**
 * A run of the task's own spec, registered on the way if it is new. `{ problem }` in plain words when the words
 * and the start cannot make one: nothing open to start from, or what the contract refuses.
 */
export function automationStudioConversationFluxNodeSpecRequest(source: AutomationStudioConversationFluxNodeRunSource, task: { words: string; startLocation: string | null | undefined; acts?: readonly string[] | undefined }, idempotencyKey: string): { request: FluxNodeRunRequest; name: string } | { problem: string } {
  const start = task.startLocation?.trim() ?? "";
  if (!start) return { problem: "nothing was open to start from. Open where this should start, then ask again" };
  if (!source.runtime) return { problem: "the environment this project works in does not say what it runs on, so there is nothing to run it in" };
  const name = automationStudioConversationFluxNodeName.ofWords(task.words, start);
  const spec = { name, runtime: source.runtime, goal: task.words.replaceAll("{", "{{").replaceAll("}", "}}"), start, scope: { acts: automationStudioConversationFluxNodeActs(task.acts ?? source.taskActs) } };
  return parsed({ spec, context: automationStudioConversationFluxNodeRunContext(source), idempotencyKey }, name);
}

/** A run of a FluxNode already registered in the person's project, by its name. */
export function automationStudioConversationFluxNodeNamedRequest(source: AutomationStudioConversationFluxNodeRunSource, name: string, idempotencyKey: string): { request: FluxNodeRunRequest; name: string } | { problem: string } {
  return parsed({ name, context: automationStudioConversationFluxNodeRunContext(source), idempotencyKey }, name);
}

/**
 * A run of a named Flow of the person's project, as its FluxNode (t1114 B13): the FluxNode service resolves which one
 * (`service/fluxnode/by-flow/`), the one way every client gets it. The Flow's name is the service's to answer.
 */
export function automationStudioConversationFluxNodeFlowRequest(source: AutomationStudioConversationFluxNodeRunSource, flow: FluxNodeRunFlow, idempotencyKey: string): { request: FluxNodeRunRequest } | { problem: string } {
  const made = parsed({ flow, context: automationStudioConversationFluxNodeRunContext(source), idempotencyKey }, flow.flowId);
  return "problem" in made ? made : { request: made.request };
}

function parsed(body: unknown, name: string): { request: FluxNodeRunRequest; name: string } | { problem: string } {
  const read = parseFluxNodeRunRequest(body);
  if (read.ok) return { request: read.value, name };
  const first = read.issues[0];
  return { problem: `what you asked could not be made into a run${first ? `: ${first.message.replace(/\.$/u, "")}` : ""}` };
}
