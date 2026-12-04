import { AUTOMATION_STUDIO_DECLARED_CONSEQUENCES_METADATA_KEY, automationStudioDispatchWithNodeRetries, type AutomationStudioLastingActCheck } from "../../../../../engine/automation/index.ts";
import type { EnvironmentViewStore } from "../../../views/index.ts";
import type { EnvironmentCallAttempt } from "./attempt.ts";
import { environmentRetryWait } from "./wait.ts";

/** The attempt that answers the call, how many there were, and how a lasting act whose outcome was unknown was settled. */
export type EnvironmentRetriedCall<Came> = { last: EnvironmentCallAttempt<Came>; attempts: number; lastingAct?: "landed" | "uncertain" };

/**
 * Runs an environment call under Core's one retry rule
 * (`automationStudioDispatchWithNodeRetries`): the first attempt and its
 * retries, the act-twice gates, the waits. Only how to make an attempt and how
 * its failure reads is the environment's. `consequences` is asked after each
 * attempt, since what a call would lastingly do is known only once its targets
 * are found; a call with any is a lasting act, which is settled by `settle` and
 * never repeated while that cannot say it did not happen.
 */
export async function runEnvironmentCallWithRetries<Came>(input: {
  store: EnvironmentViewStore;
  node: string;
  observes: boolean;
  consequences: () => readonly string[];
  attempt: () => Promise<EnvironmentCallAttempt<Came>>;
  settle: AutomationStudioLastingActCheck<EnvironmentCallAttempt<Came>>;
  signal?: AbortSignal | undefined;
}): Promise<EnvironmentRetriedCall<Came>> {
  const metadata: Record<string, string | string[]> = {};
  const node = { id: input.node, definitionId: input.node, metadata };
  let ready: (() => boolean) | undefined;
  const outcome = await automationStudioDispatchWithNodeRetries<EnvironmentCallAttempt<Came>>({
    node,
    dispatch: async () => {
      const attempt = await input.attempt();
      ready = attempt.ready;
      const lasting = [...input.consequences()];
      metadata[AUTOMATION_STUDIO_DECLARED_CONSEQUENCES_METADATA_KEY] = lasting;
      if (input.observes && lasting.length === 0) metadata.effect = "observe";
      else delete metadata.effect;
      return attempt;
    },
    read: (attempt) => (attempt.ok ? { ok: true } : { ok: false, ...(attempt.failure === undefined ? {} : { failure: attempt.failure }) }),
    checkEffect: input.settle,
    delay: (ms, signal) => environmentRetryWait(input.store, ready, ms, signal),
    ...(input.signal === undefined ? {} : { signal: input.signal })
  });
  return { last: outcome.result, attempts: outcome.attempts, ...(outcome.lastingAct === undefined ? {} : { lastingAct: outcome.lastingAct }) };
}
