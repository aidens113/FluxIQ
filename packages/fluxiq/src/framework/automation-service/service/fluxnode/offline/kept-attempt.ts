// The attempt a run's engine call stored before it failed after its answer (`./engine-failed.ts`): the answer itself is
// not handed back when the call fails, so it is read where the attempt kept it, beside its Flow
// (`../../answer-first/attempt-store/`). One build of a Flow runs at a time, so the attempt that ended on the run's Flow
// since the run started is the run's own. What the run's result reads of it: the attempt (its id, path, spend and
// simulation) and the result it stored.

import type { AutomationStudioTaskAttempt, AutomationStudioTaskResult } from "@fluxiq/contracts/automation";
import type { AutomationStudioService } from "../../../service.ts";

export type FluxNodeKeptAttempt = { attempt: AutomationStudioTaskAttempt; result?: AutomationStudioTaskResult };

export async function fluxNodeKeptAttempt(service: AutomationStudioService, on: { projectId: string; flowId: string }, since: number): Promise<FluxNodeKeptAttempt | undefined> {
  const { automationStudioAnswerFirstAttemptStoreOf } = await import("../../answer-first/attempt-store/index.ts");
  const store = automationStudioAnswerFirstAttemptStoreOf(service, { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects });
  const ended = (await store.list(on.projectId, on.flowId)).filter((record) => record.attempt.endedAtMs !== undefined && record.attempt.endedAtMs >= since);
  const latest = ended.sort((one, other) => (one.attempt.endedAtMs ?? 0) - (other.attempt.endedAtMs ?? 0)).at(-1);
  if (!latest) return undefined;
  return { attempt: latest.attempt, ...(latest.result === undefined ? {} : { result: latest.result }) };
}
