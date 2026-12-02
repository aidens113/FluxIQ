// The recorded-trace session an offline trial runs in (traces and offline
// trials, P4). Offline trials stay out of exploration (Decision 2): asked
// there, nothing runs and the answer is `offline_not_allowed_in_phase`.
// Otherwise the trace's lifecycle (`../recorded-trace-session/`) loads the
// trace on its virtual clock, hands the caller's runner a `trace` environment
// over it, and answers what the runner did beside what the trace matched. The
// whole-candidate and subflow trial runners that wrapped a matcher session
// here went with the candidate build (t1114 B8b).
//
// A cancelled build is not a verdict: whatever the runner throws goes on.

import { type ClientGatewayTraceMatcherClock } from "../../../../client-gateway/index.ts";
import type { AutomationStudioRunEnvironment } from "../../environment/index.ts";
import { automationStudioRecordedTraceLifecycle, type AutomationStudioRecordedTraceClient } from "../recorded-trace-session/index.ts";
import type { AutomationStudioOfflineTrialRefusal, AutomationStudioOfflineTrialSessionInput } from "./contracts.ts";

/** The trial runner retains its exploration restriction; recorded reproduction is a separate entry. */
export type AutomationStudioOfflineTrialTraceClient<Report> = AutomationStudioRecordedTraceClient<Report>;

export async function automationStudioOfflineTrialTraceSession<Trial, Report>(
  input: Pick<AutomationStudioOfflineTrialSessionInput, "source" | "gateway" | "phase" | "contractVersions" | "sessionView">,
  load: (clock: ClientGatewayTraceMatcherClock, contractVersions: Readonly<Record<string, string>>) => Promise<AutomationStudioOfflineTrialTraceClient<Report>>,
  run: (environment: AutomationStudioRunEnvironment) => Promise<Trial>
) {
  if (input.phase === "exploration") return refused("offline_not_allowed_in_phase", "an offline trial never runs during exploration; exploration acts on the live site");
  return await automationStudioRecordedTraceLifecycle(input, load, run);
}

function refused(reasonCode: AutomationStudioOfflineTrialRefusal["reasonCode"], detail: string): AutomationStudioOfflineTrialRefusal {
  return { status: "refused", reasonCode, detail };
}
