// The loop's purse: the cost ceiling each decision's worst case is held against
// before the decision is sent (`../build-purse/purse.ts` says why the running
// average this loop counts decisions by was not enough).
//
// **The purse is the only cost authority (t234).** A build hands the loop its
// own purse (`../loop-configuration.ts`, `purse`): one per Flow creation, with
// what earlier builds of it spent carried in, against which the instruction
// reading, the test and the judge are held as well. The loop makes no purse of
// its own then, and its count of decisions left (`../loop-budget.ts`) reads
// this one's figures. Without one, a loop given a cost budget makes its own at
// that ceiling, its spending the loop's own accounting so a decision the loop
// has counted is never charged twice; any other loop runs its decisions as they
// are. A decision the purse refuses is the only way a loop ends on cost.
//
// A call that reports costing more than it was held at is a breach. Whichever
// purse is in use, every breach on it while this loop runs is counted in this
// loop's `budgetBreaches`: the delta of the purse's own count since the loop
// began, read after each decision.
//
// **What a coming decision costs is priced from what is cached (t1146).** A
// decision re-sends what the one before it sent and a little more, and the
// provider's cache serves what that one read from it or wrote to it. So the
// purse's figures carry `decisionUsd`: the last decision's input with that much
// read from the cache, at the provider's own rates, and the loop's average
// reply -- and never more than the last decision was billed, since a bill below
// the provider's own price (a discount, a double that holds at one price and
// bills another) is the better evidence of what the next will cost. The count of decisions left (`../loop-budget.ts`) counts coming
// decisions at it; the purse still holds each one at its worst case. Counted at
// the average of the decisions so far, the two that wrote the cache at $0.05
// each made a run with $0.1992 left (owing-list, 2026-12-04) say three
// decisions when calls reading the cache cost $0.013-0.027, and its wrap-up
// began at its second decision.

import {
  AutomationStudioLlmBuildPurse,
  AutomationStudioLlmBuildPurseRefused,
  automationStudioLlmBuildPurseRun,
  type AutomationStudioLlmBuildPurseRefusal
} from "../build-purse/index.ts";
import type { AutomationStudioLlmEvidenceLoopBudget } from "../loop-budget.ts";
import type { AutomationStudioLlmEvidenceLoopAccounting } from "./accounting.ts";

export type AutomationStudioLlmEvidenceLoopPurse = {
  /** The call the purse last refused, if any; cleared before each decision. Undefined without a purse. */
  readonly refusal: AutomationStudioLlmBuildPurseRefusal | undefined;
  /** The worst case of the last call priced: the least the next, larger one can cost at worst. */
  readonly lastProjectedCostUsd: number | undefined;
  /** The purse's figures now, for the loop's count of decisions left; undefined without a purse. `callsLeft` only where a purse in its line caps calls. */
  figures(): { ceilingUsd: number; spentUsd: number; pendingUsd: number; keptBackUsd: number; callsLeft?: number; decisionUsd?: number } | undefined;
  /** Ask for a decision under the purse; throws `AutomationStudioLlmBuildPurseRefused` when it was not sent. */
  run<T>(call: () => Promise<T>): Promise<T>;
  /** The refusal a throw carries, when the throw is the purse's refusal. */
  refused(thrown: unknown): AutomationStudioLlmBuildPurseRefusal | undefined;
};

/** The purse a loop's decisions are held against: the build's, when given; else one at its cost budget; else one that holds nothing. */
export function automationStudioLlmEvidenceLoopPurse(budget: AutomationStudioLlmEvidenceLoopBudget | undefined, accounting: AutomationStudioLlmEvidenceLoopAccounting, given?: AutomationStudioLlmBuildPurse): AutomationStudioLlmEvidenceLoopPurse {
  const purse = given ?? (budget?.maxCostUsd === undefined ? undefined : new AutomationStudioLlmBuildPurse({
    ceilingUsd: budget.maxCostUsd,
    spentUsd: () => accounting.estimatedCostUsd
  }));
  // The loop's accounting as the last decision was sent, so what it reported is the change since (header, t1146).
  let sentAt: CacheFigures | undefined;
  let last: CacheFigures | undefined;
  let replies = { decisions: 0, outputTokens: 0 };
  const read = (): void => {
    if (!sentAt) return;
    const now = cacheFigures(accounting);
    const reported = { inputTokens: now.inputTokens - sentAt.inputTokens, cacheHitInputTokens: now.cacheHitInputTokens - sentAt.cacheHitInputTokens, cacheWriteInputTokens: now.cacheWriteInputTokens - sentAt.cacheWriteInputTokens, outputTokens: now.outputTokens - sentAt.outputTokens, costUsd: now.costUsd - sentAt.costUsd };
    sentAt = undefined;
    if (reported.inputTokens <= 0) return; // It reported nothing: the decision before it still says what is cached.
    last = reported;
    replies = { decisions: replies.decisions + 1, outputTokens: replies.outputTokens + reported.outputTokens };
  };
  // What a decision costs now: the last one's input, as much of it read from the cache as that one read and wrote, and the average reply.
  const decisionUsd = (): number | undefined => {
    read();
    if (!purse || !last) return undefined;
    const cached = Math.min(last.inputTokens, last.cacheHitInputTokens + last.cacheWriteInputTokens);
    const priced = purse.priceUsd(last.inputTokens, Math.round(replies.outputTokens / replies.decisions), cached);
    if (priced === undefined || !Number.isFinite(priced) || priced <= 0) return undefined;
    return last.costUsd > 0 ? Math.min(priced, last.costUsd) : priced;
  };
  const breachesAtStart = purse?.breaches ?? 0;
  const overshootAtStart = purse?.overshootUsd ?? 0;
  // Breaches on the purse since the loop began, and what they cost beyond their holds (t254); absent while there are none.
  const countBreaches = (): void => {
    const breaches = (purse?.breaches ?? 0) - breachesAtStart;
    if (breaches > 0) {
      accounting.budgetBreaches = breaches;
      accounting.budgetOvershootUsd = (purse?.overshootUsd ?? 0) - overshootAtStart;
    }
  };
  return {
    get refusal() { return purse?.refusal; },
    get lastProjectedCostUsd() { return purse?.lastProjectedCostUsd; },
    // What is kept back for judging the Flow (t254) is the loop's to leave, so its count of decisions left takes it out.
    // The calls it can still hold are read too; only a loop whose budget counts calls is bounded by them (`../loop-budget.ts`, t570).
    figures: () => {
      if (!purse) return undefined;
      const callsLeft = purse.callsLeft();
      const decision = decisionUsd();
      return { ceilingUsd: purse.ceilingUsd, spentUsd: purse.spentUsd(), pendingUsd: purse.pendingUsd(), keptBackUsd: purse.keptBackUsd(), ...(callsLeft !== undefined ? { callsLeft } : {}), ...(decision !== undefined ? { decisionUsd: decision } : {}) };
    },
    run: async (call) => {
      read();
      sentAt = cacheFigures(accounting);
      try {
        return await automationStudioLlmBuildPurseRun(purse, call);
      } finally {
        countBreaches();
      }
    },
    refused: (thrown) => thrown instanceof AutomationStudioLlmBuildPurseRefused ? thrown.refusal : undefined
  };
}

type CacheFigures = { inputTokens: number; cacheHitInputTokens: number; cacheWriteInputTokens: number; outputTokens: number; costUsd: number };

function cacheFigures(accounting: AutomationStudioLlmEvidenceLoopAccounting): CacheFigures {
  return { inputTokens: accounting.inputTokens, cacheHitInputTokens: accounting.cacheHitInputTokens ?? 0, cacheWriteInputTokens: accounting.cacheWriteInputTokens ?? 0, outputTokens: accounting.outputTokens, costUsd: accounting.estimatedCostUsd };
}
