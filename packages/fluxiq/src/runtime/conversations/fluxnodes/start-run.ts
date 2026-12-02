// Starting the FluxNode run a chat task is (I-5).
//
// - **A named Flow** (run it, improve it, build it again) runs as that Flow (`flow`), which the FluxNode service
//   resolves itself (`./flow-task.ts`).
// - **A task already registered** in the person's project starts by its name, which runs its saved Flow with no model
//   call where the Flow still does the job. A name the project does not hold yet (a task never done) starts by its
//   spec instead, which registers it on the way; keyed by its words, the run then takes the Flow those words already
//   live under (`service/fluxnode/target-of.ts`).

import type { FluxNodeRunFlow } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioConversationCommandFluxNodes, AutomationStudioConversationFluxNodeRun } from "./port.ts";
import { automationStudioConversationFluxNodeFlowRequest, automationStudioConversationFluxNodeNamedRequest, automationStudioConversationFluxNodeSpecRequest, type AutomationStudioConversationFluxNodeRunSource } from "./run-request.ts";

/** The task to run: a named Flow; or its FluxNode's name where known, and its words and start for registering it where not. */
export type AutomationStudioConversationFluxNodeTask = {
  flow?: FluxNodeRunFlow | undefined;
  name?: string | undefined;
  words?: string | undefined;
  startLocation?: string | null | undefined;
  acts?: readonly string[] | undefined;
};

export async function automationStudioConversationStartRun(
  fluxNodes: AutomationStudioConversationCommandFluxNodes,
  source: AutomationStudioConversationFluxNodeRunSource,
  task: AutomationStudioConversationFluxNodeTask,
  idempotencyKey: string
): Promise<{ run: AutomationStudioConversationFluxNodeRun } | { problem: string }> {
  if (task.flow !== undefined) {
    const made = automationStudioConversationFluxNodeFlowRequest(source, task.flow, idempotencyKey);
    if ("problem" in made) return made;
    return outcome(await fluxNodes.start(made.request));
  }
  if (task.name !== undefined) {
    const named = automationStudioConversationFluxNodeNamedRequest(source, task.name, idempotencyKey);
    if ("problem" in named) return named;
    const started = await fluxNodes.start(named.request);
    if (started.ok || started.refusal.code !== "unknown_fluxnode" || task.words === undefined) return outcome(started);
  }
  if (task.words === undefined) return { problem: "I could not tell what this task should do" };
  const made = automationStudioConversationFluxNodeSpecRequest(source, { words: task.words, startLocation: task.startLocation, acts: task.acts }, idempotencyKey);
  if ("problem" in made) return made;
  return outcome(await fluxNodes.start(made.request));
}

function outcome(started: Awaited<ReturnType<AutomationStudioConversationCommandFluxNodes["start"]>>): { run: AutomationStudioConversationFluxNodeRun } | { problem: string } {
  if (started.ok) return { run: { runId: started.value.runId, name: started.value.name } };
  return { problem: `the run could not start: ${started.refusal.message.trim().replace(/\.$/u, "") || "no reason was given"}` };
}
