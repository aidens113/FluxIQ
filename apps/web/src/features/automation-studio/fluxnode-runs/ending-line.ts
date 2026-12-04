// What a run's ending is called to a person, in one plain line. None of the four endings is a failure.

import type { PanelRunResult } from "./run-types";

const SAID: Readonly<Record<string, string>> = Object.freeze({
  achieved: "I got what you asked for, and it was checked once against what you asked.",
  budget_out: "The budget for this ran out before I could confirm it. What I found so far is kept.",
  stopped: "Stopped, as you asked. What I found so far is kept."
});

export function runEndingLine(result: Pick<PanelRunResult, "status" | "waitingFor" | "waitingReason">): string {
  if (result.status === "waiting_for_person") {
    if (result.waitingReason === "client") return `${result.waitingFor ?? "Connect the client this runs in, then carry this on."} What I found so far is kept.`;
    return result.waitingFor ?? (result.waitingReason === "setup" ? "Something needs setting up before I can start." : "This needs you before it can go on. What I found so far is kept.");
  }
  return SAID[result.status] ?? SAID.stopped!;
}
