// The one plain line the thread is told when a run the chat started has ended (I-5). The answer itself -- its
// rows, its acts, its label -- is the attempt's answer turn, read back by route through the thread the run
// noted, and a client following the run reads its events; this line only says how it stands and that what it
// found is kept. A run that failed says so and gives its cause (`endingCause`), a stop stays a stop, and a setup step
// a person must do first is said in Core's own words.

import type { FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";

/** Said for a replay accepted on its own record: it ran exactly as the run the person accepted, and nothing checked it again. */
const ON_RECORD = "I ran the saved Flow, and it went exactly as the run you accepted, so no check was needed.";

export function automationStudioConversationRunEndingWords(result: FluxNodeRunResult): string {
  switch (result.status) {
    case "achieved":
      if (result.verdict.label === "confirmed") return "I got what you asked for, and it was checked once against what you asked.";
      return result.path === "replayed" ? ON_RECORD : "I got what you asked for, though nothing checked it against what you asked.";
    case "budget_out":
      return "The budget for this ran out before I could confirm it. What I found so far is kept.";
    case "stopped":
      return result.resumeHandle === undefined ? "This was stopped before it finished. What I found so far is kept." : "Stopped, as you asked. What I found so far is kept.";
    case "failed":
      return `This failed, so I could not finish it. ${result.endingCause ?? "Something went wrong that I could not get past."} What I found so far is kept.`;
    case "waiting_for_person":
      if (result.waitingReason === "setup" && result.waitingFor) return result.waitingFor;
      if (result.waitingReason === "client" && result.waitingFor) return `${result.waitingFor} What I found so far is kept.`;
      return result.waitingFor ? `This needs you before it can go on: ${result.waitingFor.replace(/\.$/u, "")}. What I found so far is kept.` : "This needs you before it can go on. What I found so far is kept.";
  }
}
