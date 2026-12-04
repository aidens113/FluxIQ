// The results port of a chat that follows FluxNode runs: the followed runs' outcomes beside the
// client's own (when it has a results port), and the answer turn's buttons for them going through
// the FluxNode port. Run again starts the FluxNode by its name; Carry on starts a run from the
// outcome's resume handle with the budget to add, and with the secret inputs the person gave, which
// go to the port's start and nowhere else. A Carry on that is refused reads the run again: one that
// ended before Core restarted may need its secret inputs since. Rows are not exported here: a file is the host's.

import type { ChatResult, ChatResultsPort, ChatTaskOutcome, FluxNodeRunPort } from "../ports/index.ts";
import type { FluxNodeFollower } from "./follower.ts";

const NO_EXPORT = "Saving these rows as a file is not available for this run here.";

const failed = <T>(sentence: string, code: string): ChatResult<T> => ({ ok: false, sentence, code });

/** Creates it over `follower`'s outcomes and `port`; `base` is the client's own results port, if any. */
export function createFluxNodeResultsPort(follower: FluxNodeFollower, port: FluxNodeRunPort, base: ChatResultsPort | undefined): ChatResultsPort {
  const own = (attemptId: string): ChatTaskOutcome | undefined => follower.outcomes().find((outcome) => outcome.attempt.attemptId === attemptId);
  const named = (taskId: string): ChatTaskOutcome | undefined => follower.outcomes().find((outcome) => outcome.attempt.taskId === taskId);
  return {
    ...(base?.reportsSpend === undefined ? {} : { reportsSpend: base.reportsSpend }),
    async readThread(query) {
      const earlier = base === undefined ? undefined : await base.readThread(query);
      const followed = follower.outcomes();
      // An attempt both tell of is told once: by the run followed here, unless the client's record of it is newer.
      const newer = (outcome: ChatTaskOutcome): boolean => {
        const own = followed.find((each) => each.attempt.attemptId === outcome.attempt.attemptId);
        return own === undefined || (outcome.attempt.endedAtMs ?? Infinity) > (own.attempt.endedAtMs ?? Infinity);
      };
      const kept = earlier?.ok === true ? earlier.value.outcomes.filter(newer) : [];
      return { ok: true, value: { outcomes: [...kept, ...followed.filter((each) => !kept.some((outcome) => outcome.attempt.attemptId === each.attempt.attemptId))] } };
    },
    async readAttempt(query) {
      const mine = own(query.attemptId);
      if (mine !== undefined) return { ok: true, value: mine };
      return base === undefined ? failed("I could not find that attempt.", "not_found") : base.readAttempt(query);
    },
    async exportRows(query) {
      if (follower.owns(query.runId)) return { ok: false, sentence: NO_EXPORT, unsupported: true };
      return base === undefined ? { ok: false, sentence: NO_EXPORT, unsupported: true } : base.exportRows(query);
    },
    async runAgain(query) {
      const mine = named(query.taskId);
      if (mine === undefined) return base === undefined ? { ok: false, sentence: "This chat cannot start that again.", unsupported: true } : base.runAgain(query);
      const started = await port.start({ name: mine.attempt.taskId });
      if (!started.ok) return started;
      follower.follow({ runId: started.value.runId, name: started.value.name ?? mine.attempt.taskId });
      return { ok: true, value: { attemptId: started.value.runId } };
    },
    async addBudgetAndCarryOn(query) {
      const mine = own(query.attemptId);
      if (mine === undefined) {
        const carry = base?.addBudgetAndCarryOn;
        return carry === undefined ? { ok: false, sentence: "This chat cannot carry that on.", unsupported: true } : carry.call(base, query);
      }
      if (mine.resumeHandle === undefined) return failed("There is nothing to carry on from.", "invalid_request");
      const runId = mine.attempt.runId;
      const started = await port.start({ resumeHandle: mine.resumeHandle, ...(query.addUsd > 0 ? { addBudgetUsd: query.addUsd } : {}), ...(query.secretInputs === undefined ? {} : { secretInputs: query.secretInputs }) });
      if (!started.ok) {
        if (runId !== undefined) await follower.refresh(runId);
        return started;
      }
      follower.follow({ runId: started.value.runId, name: started.value.name ?? mine.attempt.taskId, ...(runId === undefined ? {} : { continues: runId }) });
      return { ok: true, value: { attemptId: started.value.runId, budgetUsd: mine.attempt.budget.usd + query.addUsd } };
    }
  };
}
