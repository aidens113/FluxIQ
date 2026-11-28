import { emitAutomationStudioActivity, emitAutomationStudioActivityStatus } from "../../../../../runtime/activity/index.ts";

/** A plain line in the chat from the attempt itself: Core's words, never a page's or a model's. */
export function automationStudioAnswerFirstSay(title: string, text: string): void {
  emitAutomationStudioActivity({ phase: "building", label: title, detail: { kind: "note", title, text } });
}

/**
 * Says that the model service is not answering and FluxIQ waits before asking
 * again, with the wait's length as the unit's live status (t1099), takes the
 * wait, and ends the status once it is over, whichever way the wait ends. The
 * note's words are the caller's (`next.say`, the keep-going table).
 */
export async function automationStudioAnswerFirstModelServiceWait(input: { say: string; waitMs: number; sleep: () => Promise<void> }): Promise<void> {
  const title = "Waiting for the model service";
  emitAutomationStudioActivity({ phase: "building", label: title, detail: { kind: "note", title, text: input.say }, status: { kind: "model_service", seconds: Math.max(1, Math.round(input.waitMs / 1000)) } });
  try {
    await input.sleep();
  } finally {
    emitAutomationStudioActivityStatus({ label: title, phase: "building", status: null });
  }
}
