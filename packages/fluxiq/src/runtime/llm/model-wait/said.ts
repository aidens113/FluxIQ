// A wait for a failing model, said to the person while it stands.
//
// A call retries inside itself until it is answered (`../../models/retry/call.ts`),
// so its waits are in no loop's trace and nothing else would say them: a run would
// sit silent for a minute at a time. A long one is a note in the chat and the
// unit's live status, and the status ends with the wait, however it ends. A short
// one is over before it could be read and is not said.

import { automationStudioActivityStorage, emitAutomationStudioActivity, emitAutomationStudioActivityStatus } from "../../activity/index.ts";
import { automationStudioLlmModelWaitWords } from "../../models/retry/index.ts";

/** A wait this long or longer is said: shorter, and it is over about as soon as it is read. */
const SAID_FROM_MS = 5_000;

const TITLE = "Waiting for the model service";

export async function automationStudioLlmModelServiceWaitSaid(wait: { waitMs: number; why?: "no_answer" | "unusable"; /** What was thrown, screened, where the call failed on this side. */ cause?: string }, take: () => Promise<void>): Promise<void> {
  if (wait.waitMs < SAID_FROM_MS) return await take();
  // In whatever phase the work is, so a wait deep in a check does not read as building.
  const phase = automationStudioActivityStorage.getStore()?.lastPhase ?? "building";
  emitAutomationStudioActivity({
    phase, label: TITLE,
    detail: { kind: "note", title: TITLE, text: automationStudioLlmModelWaitWords(wait.waitMs, wait.why, wait.cause) },
    status: { kind: "model_service", seconds: Math.max(1, Math.round(wait.waitMs / 1000)) }
  });
  try {
    await take();
  } finally {
    emitAutomationStudioActivityStatus({ label: TITLE, phase, status: null });
  }
}
