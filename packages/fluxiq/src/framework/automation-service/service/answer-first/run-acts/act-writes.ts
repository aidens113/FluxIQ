// How an attempt's act record is written (t1124): every change to it goes to the Flow's own store (`./store.ts`), which
// must take it before a press, and then to the task's memory, the latest slot and, for a code caller's execution, its
// scope's. A scoped execution must durably keep its own record on every write: another run may replace both latest
// slots before it resumes. Unscoped chat keeps its best-effort task copy.
//
// **After an achieved ending every write carries its done mark** (`runtime/answer-first/act-record/done-in-achieved.ts`).
// The record writes its whole self on each change, one write at a time and none awaited by the change that asked it,
// while the ending marks what stood in the same slots (`../attempt/remember.ts`). A write asked late (the draft's save
// names acts by their steps after the ending's first flush, `../attempt/draft-save.ts`) landed after the mark and put
// the record back without it, so a later run could read a lasting act as not done. Once `endedAchieved` is said, each
// write is marked as it goes out, so none can take the mark back. The ending waits for the writes asked before it and
// then sends one last write of the whole record through `persist`, so the Flow's store holds the mark as the task does.
//
// **One write at a time, in the order asked.** The record already asks one at a time; the ending's last write is asked
// here directly, so the writes are ordered here too, and no older copy of the record can land after a newer one.
//
// **None once Core has closed (t1125).** A closing service stops its attempts and waits for their writes
// (`../attempt-in-flight/close.ts`); after that the next Core may already be reading the same files, and a late write
// would land over what it read. So a write asked after `closed` is refused, as a failed write is: the record keeps it
// as a failure, and it changes nothing on disk.

import { automationStudioAttemptActMarkDoneInAchieved, type AutomationStudioAttemptActRecordData } from "../../../../../runtime/answer-first/act-record/index.ts";
import type { AutomationStudioAnswerFirstTaskMemoryStore } from "../task-memory/index.ts";
import type { AutomationStudioAnswerFirstRunActStore } from "./store.ts";

/** The record's `persist`, and the ending's word that the attempt ended achieved. */
export function automationStudioAnswerFirstActWrites(input: {
  acts: Pick<AutomationStudioAnswerFirstRunActStore, "save">;
  memory: Pick<AutomationStudioAnswerFirstTaskMemoryStore, "update">;
  projectId: string;
  flowId: string;
  taskId: string;
  attemptId: string;
  scope: string | undefined;
  setAside: AutomationStudioAttemptActRecordData | undefined;
  /** Whether the service the attempt ran in has closed (`../attempt-in-flight/close.ts`): then no write lands (header). Absent, never. */
  closed?: (() => boolean) | undefined;
}): { persist: (data: AutomationStudioAttemptActRecordData) => Promise<void>; endedAchieved: () => void } {
  const { acts, memory, projectId, flowId, taskId, attemptId, scope, setAside, closed } = input;
  let achieved = false;
  let order: Promise<void> = Promise.resolve();
  const write = async (written: AutomationStudioAttemptActRecordData): Promise<void> => {
    if (closed?.() === true) throw new Error("The act record was not written: Core had closed, and the next Core reads the record as this one left it.");
    const data = achieved ? automationStudioAttemptActMarkDoneInAchieved(written) : written;
    await acts.save(projectId, flowId, data);
    const kept = { attemptId, flowId, data, ...(setAside ? { earlier: setAside } : {}) };
    const save = () => memory.update(projectId, taskId, (current) => ({
      ...current, acts: kept,
      ...(scope === undefined ? {} : { actsByScope: { ...current.actsByScope, [scope]: kept } })
    }), { scoped: scope !== undefined });
    if (scope !== undefined) {
      await save();
      return;
    }
    try {
      await save();
    } catch {
      /* best-effort: unscoped, the Flow's store already took the record, and a failed task copy costs the attempt nothing */
    }
  };
  const persist = (written: AutomationStudioAttemptActRecordData): Promise<void> => {
    const turn = order.then(() => write(written));
    order = turn.then(() => undefined, () => { /* best-effort: this chain only orders the writes, and each caller is handed its own failure */ });
    return turn;
  };
  return { persist, endedAchieved: () => { achieved = true; } };
}
