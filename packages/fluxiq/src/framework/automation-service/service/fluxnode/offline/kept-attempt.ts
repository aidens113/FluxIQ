// The attempt a run opened or carried on, read where it was kept, beside its Flow (`../../answer-first/attempt-store/`),
// for a run whose engine call handed back no answer: one the offline engine failed after its answer was stored
// (`./engine-failed.ts`), one that waits for setup part-way (a model key rejected, a model the provider no longer knows),
// and a carried-on run stopped before its attempt went on. It is found by its id, which the run learned as the attempt
// became live (`../../answer-first/interrupted/opened-attempt.ts`) or as it carried it on, never by when it started: a
// carried-on attempt keeps the start it always had (t1131 finding 13). Nothing for an attempt that kept no row, which
// tried nothing. What the run's result reads of it: the attempt (its id, path, spend and simulation) and the result it
// stored.

import type { AutomationStudioTaskAttempt, AutomationStudioTaskResult } from "@fluxiq/contracts/automation";
import type { AutomationStudioService } from "../../../service.ts";

export type FluxNodeKeptAttempt = { attempt: AutomationStudioTaskAttempt; result?: AutomationStudioTaskResult };

export async function fluxNodeKeptAttempt(service: AutomationStudioService, on: { projectId: string; flowId: string }, attemptId: string | undefined): Promise<FluxNodeKeptAttempt | undefined> {
  if (attemptId === undefined) return undefined;
  const { automationStudioAnswerFirstAttemptStoreOf } = await import("../../answer-first/attempt-store/index.ts");
  const store = automationStudioAnswerFirstAttemptStoreOf(service, { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects });
  const kept = await store.get(on.projectId, on.flowId, attemptId);
  if (!kept) return undefined;
  return { attempt: kept.attempt, ...(kept.result === undefined ? {} : { result: kept.result }) };
}
