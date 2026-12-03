import { automationStudioRunOverrides } from "../../../runtime/run-overrides/index.ts";

/**
 * The longest one wait between two attempts of the same node.
 *
 * It matches the recorded-readiness ceiling on purpose: 30 s is the longest this
 * runtime ever holds a run up for one thing, and a second number would be a
 * second answer to the same question.
 */
export const AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS = 30_000;

/**
 * The longest all the waits at one arrival at one node may add up to.
 *
 * Defaults must not turn a fast failure into a long hang. Without this bound a
 * document could ask for 25 attempts at a minute each and pin a run to one node
 * for half an hour with every check green, which is the shape of a hang, not of a
 * defence.
 *
 * It is sized for the default's three retries, and is the allowance of a run
 * that sets no other: a run's own is `automationStudioNodeRetryWaitAllowanceMs`.
 */
export const AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS = 60_000;

/**
 * The retries the per-node allowance above was sized for: the default policy's three
 * (`AUTOMATION_STUDIO_DEFAULT_NODE_RETRY_POLICY`, `../retry-policy.ts`, which
 * imports this directory and so cannot be imported back; a test holds the two
 * equal).
 */
const ALLOWANCES_SIZED_FOR_RETRIES = 3;

/**
 * The most all the waits at one arrival at one node may add up to in the
 * current run (W3, t899): the run's own figure when its overrides frame gives
 * one, else the per-node bound above scaled with the attempts the run gives
 * every node, so that a run raising its retries is not cut short by an
 * allowance sized for three (every attempt past it would wait nothing and
 * hammer the site). A run with no frame gets the bound itself.
 */
export function automationStudioNodeRetryWaitAllowanceMs(): number {
  const frame = automationStudioRunOverrides();
  const given = usable(frame?.retryWaits?.perNodeMs);
  if (given !== undefined) return given;
  const attempts = frame?.nodeAttempts;
  const retries = typeof attempts === "number" && Number.isFinite(attempts) ? Math.floor(attempts) - 1 : 0;
  return retries > ALLOWANCES_SIZED_FOR_RETRIES ? (AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS * retries) / ALLOWANCES_SIZED_FOR_RETRIES : AUTOMATION_STUDIO_MAX_NODE_RETRY_WAIT_MS;
}

/**
 * The most all the waits in the current run may add up to, where the run's own
 * settings state one (`retryWaits.perRunMs`), else nothing: a run waits as its
 * steps and their sites ask.
 *
 * **Core sets no figure of its own (t1131).** It was five minutes, and past it
 * the run stopped attempting again at all, so every later step got one attempt
 * instead of the user's first and three retries ("Every node retries
 * automatically", 2026-10-07) and a run on a slow site failed by a clock. A run
 * failing everywhere ends by its result, the purse, a person's Stop or loop
 * detection. A figure a run states only shortens its waits; it never takes an
 * attempt away.
 */
export function automationStudioRunRetryWaitAllowanceMs(): number | undefined {
  return usable(automationStudioRunOverrides()?.retryWaits?.perRunMs);
}

/** What one wait costs, and whether a bound shortened it. */
export type AutomationStudioRetryWait = {
  waitMs: number;
  /** True when a bound cut the wait below what the backoff table or the hint asked for. */
  bounded: boolean;
};

/**
 * The wait before the next attempt: the longer of the backoff table and the
 * source's own hint, held to the per-attempt bound, then to what this node has
 * left, and to what the run has left where the run states an allowance.
 *
 * The hint wins over the table when it is longer, because a service that says
 * "not for another two seconds" knows something the table does not, and ignoring
 * it earns another refusal. The bounds win over both, because a remote service
 * does not own the clock of the run.
 */
export function automationStudioBoundedRetryWaitMs(input: {
  backoffMs: number;
  hintedWaitMs?: number;
  nodeWaitedMs: number;
  runWaitedMs: number;
}): AutomationStudioRetryWait {
  const asked = Math.max(finite(input.backoffMs), finite(input.hintedWaitMs));
  const nodeRemaining = Math.max(0, automationStudioNodeRetryWaitAllowanceMs() - finite(input.nodeWaitedMs));
  const runAllowance = automationStudioRunRetryWaitAllowanceMs();
  const runRemaining = runAllowance === undefined ? Number.POSITIVE_INFINITY : Math.max(0, runAllowance - finite(input.runWaitedMs));
  const waitMs = Math.min(asked, AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS, nodeRemaining, runRemaining);
  return { waitMs, bounded: waitMs < asked };
}

/** A figure a run's overrides frame gives, when it is one: a finite number of at least zero. */
function usable(given: number | undefined): number | undefined {
  return typeof given === "number" && Number.isFinite(given) && given >= 0 ? given : undefined;
}

function finite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
