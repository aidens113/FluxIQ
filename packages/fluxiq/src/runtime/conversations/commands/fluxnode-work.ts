// What create-here, explore, improve and a Run share (t1114 I-5): the work is one FluxNode run. It is started,
// the turn's answer is told it at once (`context.runStarted`, so a client follows its events), and the command
// then waits for its ending and says one plain line of it in the thread. A run that cannot start says why, and
// how far the command had got before it.

import { randomUUID } from "node:crypto";
import { automationStudioConversationRunEndingWords, automationStudioConversationRunSettled, automationStudioConversationStartRun, type AutomationStudioConversationFluxNodeTask } from "../fluxnodes/index.ts";
import { automationStudioConversationPairedClientId } from "./caller.ts";
import type { AutomationStudioConversationCommandContext, AutomationStudioConversationCommandOutcome } from "./command.ts";
import type { AutomationStudioConversationCommandProgress } from "./progress.ts";

export async function automationStudioConversationFluxNodeWork(context: AutomationStudioConversationCommandContext, progress: AutomationStudioConversationCommandProgress, task: AutomationStudioConversationFluxNodeTask): Promise<AutomationStudioConversationCommandOutcome> {
  // One turn is one run: the same turn asked again returns the run it started (`idempotencyKey`).
  const key = context.answerTurnId ? `chat.${context.answerTurnId}` : `chat.${randomUUID()}`;
  const clientSessionId = context.paired ? automationStudioConversationPairedClientId(context.sessionId) : undefined;
  // The runtime is the environment's that serves this project, never one Core picks (`../fluxnodes/environments.ts`).
  const runtime = await context.fluxNodes.runtimeOf(context.projectId);
  const started = await automationStudioConversationStartRun(context.fluxNodes, { ...context, clientSessionId, runtime }, task, key);
  if ("problem" in started) return progress.failed(started.problem);
  const { run } = started;
  progress.carry({ runId: run.runId });
  context.runStarted?.(run);
  const ended = await automationStudioConversationRunSettled(context.fluxNodes, run.runId);
  if ("unread" in ended) return { ...progress.failed(`I could not read how the run went: ${ended.unread}`), run };
  const result = ended.state.result;
  if (!result) return { ...progress.failed("the run ended without a result"), run };
  progress.carry({ flowId: result.flowId });
  return { ...progress.succeeded(automationStudioConversationRunEndingWords(result)), run };
}
