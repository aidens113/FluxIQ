// A refusal made before any model call, as the answer-first path returns it (plan, "Keep Going
// Until The Result"): a normal `status: "setup_needed"` that says what to do, with no attempt
// started. No failure is reported, because no task was tried. A code the table does not answer
// for, and a person's Stop, go on as they were thrown. **Whatever a stopped build threw is its Stop**
// (`stopping`, the build's own cancellation), however the stage it was in classified it: a Stop is
// nothing a person can set up.
//
// **A call only a person can get past** (a key rejected, an unknown model, a request the provider will not take, a provider
// that said to come back later than Core waits, a call that throws the same thing every time: `../../../../../runtime/answer-first/keep-going/refused-request.ts`, t1131) is the same step, whether or not the
// attempt had done something first: what it did is kept (`../attempt/rounds.ts`), and this says the cause and what to do.
//
// **The return is not in the build's result union**, which this lane does not own and which a
// caller reads field by field. It travels under that type and `automationStudioAnswerFirstSetupOf`
// reads it back. What must change outside to carry it to the chat is in
// `docs/working/answer-first-plan/reports/exploration-path/endings.md`.

import { emitAutomationStudioActivity } from "../../../../../runtime/activity/index.ts";
import { automationStudioAnswerFirstRefusedRequest } from "../../../../../runtime/answer-first/keep-going/index.ts";
import { automationStudioAnswerFirstPreModelStep } from "../../../../../runtime/answer-first/pre-model/index.ts";
import { parseAutomationStudioFlowBootstrapGenerationError } from "../../../../../runtime/flow-authoring/bootstrap/generation-failure/index.ts";
import type { AutomationStudioGenerateFlowBootstrapAdaptationResult } from "../../flow-bootstrap-commands/index.ts";

// Said straight to the activity stream, as the attempt's own line is (`../attempt/say.ts`): the attempt imports this
// directory for `./no-model.ts`, so this directory cannot import the attempt back.
const TITLE = "Before I can start";
/** For a call refused along the way: something may have been done by then. */
const REFUSED_TITLE = "Before I can go on";

/** What the person is told to do, and the code it came from, for a reader of the record. */
export type AutomationStudioAnswerFirstSetupNeeded = {
  projectId: string;
  flowId: string;
  status: "setup_needed";
  code: string;
  say: string;
};

/** The setup step for a refusal the table answers for, said in the chat; anything else thrown again (header). */
export function automationStudioAnswerFirstSetupOnRefusal(request: { projectId: string; flowId: string }, error: unknown, stopping?: AbortSignal): AutomationStudioGenerateFlowBootstrapAdaptationResult {
  const code = stopping?.aborted === true || (error as { name?: unknown } | null)?.name === "AbortError" ? undefined : parseAutomationStudioFlowBootstrapGenerationError(error)?.code;
  const refused = code === undefined ? undefined : automationStudioAnswerFirstRefusedRequest(error);
  const step = code === undefined ? undefined : automationStudioAnswerFirstPreModelStep(code) ?? refused;
  if (code === undefined || !step) throw error;
  const title = refused ? REFUSED_TITLE : TITLE;
  emitAutomationStudioActivity({ phase: "building", label: title, detail: { kind: "note", title, text: step.say } });
  const needed: AutomationStudioAnswerFirstSetupNeeded = { projectId: request.projectId, flowId: request.flowId, status: "setup_needed", code, say: step.say };
  return needed as unknown as AutomationStudioGenerateFlowBootstrapAdaptationResult;
}

/** The setup step a build's result is, or nothing. */
export function automationStudioAnswerFirstSetupOf(result: unknown): AutomationStudioAnswerFirstSetupNeeded | undefined {
  return (result as { status?: unknown } | null)?.status === "setup_needed" ? result as AutomationStudioAnswerFirstSetupNeeded : undefined;
}
