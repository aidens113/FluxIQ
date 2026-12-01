import { automationStudioLlmRunFrames } from "./frames.ts";

/**
 * Runs `work` as a run (`./frames.ts`): every call it makes, however deep,
 * belongs to this run, and when `work` settles, by returning or throwing, each
 * end registered in it (`automationStudioLlmAtRunEnd`) is called once. Inside a
 * run that is still open, `work` joins that run and ends nothing itself. An end
 * that throws does not stop the others. An end's error never replaces the
 * run's own: when `work` threw and an end failed too, both are thrown together
 * as one `AggregateError`, the run's error first; when only ends failed, their
 * error is thrown once all have run.
 */
export async function automationStudioLlmWithinRun<T>(work: () => Promise<T>): Promise<T> {
  const open = automationStudioLlmRunFrames.getStore();
  if (open && !open.ended) return await work();
  const frame = { ended: false, ends: new Map<object, Map<string, () => void>>() };
  let answer: T;
  try {
    answer = await automationStudioLlmRunFrames.run(frame, work);
  } catch (error) {
    const failures = endRun(frame);
    if (failures.length === 0) throw error;
    throw new AggregateError([error, ...failures], `The run failed (${error instanceof Error ? error.message : String(error)}), and ending it failed too.`);
  }
  const failures = endRun(frame);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Ending a run failed in more than one place.");
  return answer;
}

/** Marks the run ended and calls each end once, returning what any of them threw. */
function endRun(frame: { ended: boolean; ends: Map<object, Map<string, () => void>> }): unknown[] {
  frame.ended = true;
  const failures: unknown[] = [];
  for (const owned of frame.ends.values()) {
    for (const end of owned.values()) {
      try {
        end();
      } catch (error) {
        failures.push(error);
      }
    }
  }
  frame.ends.clear();
  return failures;
}
