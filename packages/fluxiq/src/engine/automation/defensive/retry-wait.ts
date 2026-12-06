import { automationStudioExplicitSetting, automationStudioSetting } from "../../../runtime/run-settings/index.ts";

/**
 * The longest one wait between two attempts of the same node.
 *
 * It matches the recorded-readiness ceiling on purpose: 30 s is the longest this
 * runtime ever holds a run up for one thing, and a second number would be a
 * second answer to the same question.
 */
export const AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS = 30_000;

/**
 * How much waiting at one arrival at one node may still grow: past it the waits
 * stop growing and the last one repeats, so every attempt keeps a wait before it
 * and no site is asked again at once (t1131 finding 8). It takes no attempt
 * away.
 *
 * It is sized for the default's three retries, and is the allowance of a node
 * that declares no more: `automationStudioNodeRetryWaitAllowanceMs` scales it.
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
 * The waiting allowance at one arrival at one node in the current run (W3,
 * t899): the run's own figure when its overrides frame gives one, else the
 * figure above scaled with the attempts of the policy the node runs under
 * (`maxAttempts`), or with those the run gives every node when the caller names
 * no policy.
 */
export function automationStudioNodeRetryWaitAllowanceMs(maxAttempts?: number): number {
  const given = usable(automationStudioSetting<number>("retryWaits.perNodeMs"));
  if (given !== undefined) return given;
  const configuredRetries = automationStudioExplicitSetting<number>("retries");
  const attempts = maxAttempts ?? (typeof configuredRetries === "number" && Number.isFinite(configuredRetries) ? configuredRetries + 1 : undefined);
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
 * attempt, or the wait before it, away.
 */
export function automationStudioRunRetryWaitAllowanceMs(): number | undefined {
  return usable(automationStudioSetting<number>("retryWaits.perRunMs"));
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
 *
 * **A spent allowance never leaves an attempt with no wait (t1131 finding 8).**
 * A figure the run itself states for one node is shared over the retries the
 * node has left, so the waits add up to no more than it and each gets its part.
 * Past Core's own allowance, or a figure the run states for the whole run, the
 * last wait taken repeats. Only a person's own figure of zero means no waits.
 */
export function automationStudioBoundedRetryWaitMs(input: {
  backoffMs: number;
  hintedWaitMs?: number;
  nodeWaitedMs: number;
  runWaitedMs: number;
  /** The last wait the run took, which repeats once an allowance is spent. */
  lastWaitMs?: number;
  /** The attempts of the policy the node runs under, the first included. */
  maxAttempts?: number;
  /** How many of them have been made. */
  attemptsMade?: number;
}): AutomationStudioRetryWait {
  const asked = Math.max(finite(input.backoffMs), finite(input.hintedWaitMs));
  const held = Math.min(asked, AUTOMATION_STUDIO_MAX_RETRY_WAIT_MS);
  const nodeRemaining = Math.max(0, automationStudioNodeRetryWaitAllowanceMs(input.maxAttempts) - finite(input.nodeWaitedMs));
  if (usable(automationStudioSetting<number>("retryWaits.perNodeMs")) !== undefined) {
    const retriesLeft = input.maxAttempts === undefined ? 1 : Math.max(1, input.maxAttempts - Math.max(1, finite(input.attemptsMade)));
    return within(asked, Math.min(held, Math.ceil(nodeRemaining / retriesLeft)), input);
  }
  return within(asked, held <= nodeRemaining ? held : Math.max(nodeRemaining, Math.min(held, finite(input.lastWaitMs))), input);
}

/** A wait held to what the run has left, where the run states an allowance; past it the last wait taken repeats. */
function within(asked: number, wait: number, input: { runWaitedMs: number; lastWaitMs?: number }): AutomationStudioRetryWait {
  const allowance = automationStudioRunRetryWaitAllowanceMs();
  const remaining = allowance === undefined ? Number.POSITIVE_INFINITY : Math.max(0, allowance - finite(input.runWaitedMs));
  const waitMs = wait <= remaining ? wait : Math.max(remaining, Math.min(wait, finite(input.lastWaitMs)));
  return { waitMs, bounded: waitMs < asked };
}

/** A figure a run's overrides frame gives, when it is one: a finite number of at least zero. */
function usable(given: number | undefined): number | undefined {
  return typeof given === "number" && Number.isFinite(given) && given >= 0 ? given : undefined;
}

function finite(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
