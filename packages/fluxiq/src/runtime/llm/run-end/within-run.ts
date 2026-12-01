import { automationStudioLlmRunFrames } from "./frames.ts";

/**
 * Runs `work` as a run (`./frames.ts`): every call it makes, however deep,
 * belongs to this run, and when `work` settles, by returning or throwing, each
 * end registered in it (`automationStudioLlmAtRunEnd`) is called once. Inside a
 * run that is still open, `work` joins that run and ends nothing itself. An end
 * that throws does not stop the others; its error is thrown once all have run.
 */
export async function automationStudioLlmWithinRun<T>(work: () => Promise<T>): Promise<T> {
  const open = automationStudioLlmRunFrames.getStore();
  if (open && !open.ended) return await work();
  const frame = { ended: false, ends: new Map<object, Map<string, () => void>>() };
  try {
    return await automationStudioLlmRunFrames.run(frame, work);
  } finally {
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
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "Ending a run failed in more than one place.");
  }
}
