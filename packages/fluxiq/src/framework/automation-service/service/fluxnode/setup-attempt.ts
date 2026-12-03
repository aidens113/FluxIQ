// The attempt a run that waits for setup left behind, where it had done something before what it needed setting up
// stopped it: a model key rejected part-way, a model the provider no longer knows (`../answer-first/attempt/rounds.ts`).
// The setup step hands back no answer, so what the attempt did and spent is read where it was kept, and the run's result
// carries it. One build of a Flow runs at a time, so the latest attempt on the run's Flow that began, or was carried on,
// since the run started is the run's own. Nothing for a run whose attempt never started: it kept no row.

import type { AutomationStudioService } from "../../service.ts";
import type { FluxNodeKeptAttempt } from "./offline/index.ts";

export async function fluxNodeSetupAttempt(service: AutomationStudioService, on: { projectId: string; flowId: string }, since: number): Promise<FluxNodeKeptAttempt | undefined> {
  const { automationStudioAnswerFirstAttemptStoreOf } = await import("../answer-first/attempt-store/index.ts");
  const store = automationStudioAnswerFirstAttemptStoreOf(service, { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects });
  const begun = (await store.list(on.projectId, on.flowId)).filter((record) => record.attempt.startedAtMs >= since && record.attempt.endedAtMs === undefined);
  const latest = begun.sort((one, other) => one.attempt.startedAtMs - other.attempt.startedAtMs).at(-1);
  if (!latest) return undefined;
  return { attempt: latest.attempt, ...(latest.result === undefined ? {} : { result: latest.result }) };
}
