import { automationStudioAnswerFirstKeptProven } from "../task-memory/kept-proven.ts";
import type { AutomationStudioAnswerFirstTaskMemory } from "../task-memory/index.ts";
import type { AutomationStudioAnswerFirstAttemptStore } from "./store.ts";

/**
 * Puts what the task's memory decided of the Flow an attempt left onto that attempt's row, so whoever tells the attempt
 * (`./outcome-of-record.ts`) says what the memory says and works out no proof of its own (t1138). Asked with the memory
 * as `remember` wrote it. A row that could not be written costs the decision on the row and never the memory: it is
 * answered, not thrown, and the Flow then reads as not proven, which claims less than is true and never more.
 */
export async function automationStudioAnswerFirstKeepProven(store: Pick<AutomationStudioAnswerFirstAttemptStore, "saveProvenWhole">, at: { projectId: string; flowId: string; attemptId: string }, memory: Pick<AutomationStudioAnswerFirstTaskMemory, "best" | "latest">): Promise<{ ok: boolean }> {
  try {
    await store.saveProvenWhole(at.projectId, at.flowId, at.attemptId, automationStudioAnswerFirstKeptProven(memory));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
