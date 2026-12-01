// The model's own message for a thought row, for the status line. Core's
// recovery ladder says its choices and ends as thought rows too, but those are
// FluxIQ's words, not the model's: the run's retry line says them (`run-retry.ts`),
// and a ladder end from a Core that worded it wrongly must never reach the
// status as a message ("Trying again didn't fix the step" for a step nothing
// pressed again, t366).

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { isRecoveryLadderTitle } from "../run-retry.ts";
import { modelMessageText } from "./message.ts";
import { isModelThought } from "./thought.ts";

/** The model's screened message of `event`, or nothing when it is not the model's words. */
export function modelNarration(event: ClientGatewayActivity): string | undefined {
  if (!isModelThought(event) || isRecoveryLadderTitle(event.detail?.kind === "thought" ? event.detail.title : "")) return undefined;
  return modelMessageText(event.detail?.text);
}
