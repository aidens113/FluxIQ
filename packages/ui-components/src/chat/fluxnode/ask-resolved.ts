// The row that settles a question a person answered, so the card is marked from it and never guessed.

import type { ClientGatewayActivity } from "fluxiq/ui";
import { rowBase, type FluxNodeActivityContext } from "./row-base.ts";

/**
 * The same ask id and title as the question, `succeeded` when the person went on and `failed` when they
 * declined, with the sentence a client shows. `after` is the run's newest event, so the row sorts after
 * everything the run has said and never collides with its next sequence number.
 */
export function fluxNodeAskResolved(
  question: { runId: string; eventId: string; reason: string },
  answer: "done" | "declined",
  after: { seq: number; at: number },
  context: FluxNodeActivityContext = {}
): ClientGatewayActivity {
  const done = answer === "done";
  return {
    ...rowBase({ runId: question.runId, seq: after.seq + 0.5, at: after.at }, context),
    phase: "running",
    label: done ? "Going on" : "Not going on",
    detail: {
      kind: "ask",
      title: question.reason,
      text: done ? "You pressed Continue." : "You said not now.",
      status: done ? "succeeded" : "failed",
      ref: question.eventId,
      resolution: done ? "answered" : "declined"
    }
  };
}
