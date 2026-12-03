// The wait a provider asked for, in milliseconds, or nothing when it asked for
// none.
//
// **What reaches this.** A `Retry-After` is the one place a rate limit says how
// long to wait. Core's adapters read it off the refused answer's headers into
// `retryAfterMs` on the failure they throw (`../failures/contracts.ts`); a foreign
// adapter may state it as a field of its own, in a headers bag it brought with
// it, or on its refusal record, and each is read here. A failure that carries
// none waits by the schedule.
//
// A hint longer than the schedule's next wait is honoured in full (t1131): it was
// clamped at five seconds, which asked a provider that had said "in a minute"
// twelve times in that minute. The wait is said to the person and a Stop ends it at
// once. One longer than the longest wait there is is never slept on: the run waits
// for the person, told when the provider said to come back (`./decision.ts`).
//
// `runtime/executor/defensive/retry-hint.ts` answers the same question for a
// node's transport fault. The two should be one function; they are not yet
// because this one must not import a value across that directory edge while the
// other is still in flight. Named here so the duplication is visible rather than
// discovered.

/** Keys a failure may state its own delay under, in the order they are read. */
const HINT_KEYS: readonly string[] = ["retryAfterMs", "retryAfter", "retry-after", "Retry-After"];

export function automationStudioLlmProviderRetryHintMs(failure: unknown, now: number): number | undefined {
  for (const bag of [failure, property(failure, "headers"), property(failure, "refusal"), property(property(failure, "response"), "headers")]) {
    if (bag === undefined || bag === null) continue;
    for (const key of HINT_KEYS) {
      const read = metadata(bag, key);
      if (read === undefined || read === null) continue;
      const parsed = key === "retryAfterMs" ? milliseconds(read) : seconds(read, now);
      if (parsed !== undefined) return parsed;
    }
  }
  return undefined;
}

/**
 * A bag that answers `get` answers through it -- a `Headers` is the case that
 * matters -- and a plain object answers by own key.
 *
 * Nothing guards a throw from `get`: it is called with a header name the
 * transport itself defines, and a bag that threw on one is broken in a way a
 * silent absence would hide.
 */
function metadata(bag: unknown, key: string): unknown {
  if (typeof bag !== "object" || bag === null) return undefined;
  const get = (bag as { get?: unknown }).get;
  if (typeof get === "function") return (get as (name: string) => unknown).call(bag, key);
  return property(bag, key);
}

function property(source: unknown, key: string): unknown {
  if (typeof source !== "object" || source === null) return undefined;
  return (source as Record<string, unknown>)[key];
}

function milliseconds(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

/** `Retry-After` as the transport spells it: seconds, or the instant to try again at. */
function seconds(value: unknown, now: number): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? Math.round(value * 1_000) : undefined;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const numeric = Number(value.trim());
  if (Number.isFinite(numeric)) return numeric >= 0 ? Math.round(numeric * 1_000) : undefined;
  const instant = Date.parse(value.trim());
  if (!Number.isFinite(instant)) return undefined;
  return Math.max(0, Math.round(instant - now));
}
