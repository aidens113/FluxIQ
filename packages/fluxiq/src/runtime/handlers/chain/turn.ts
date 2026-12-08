// One handler's turn at one need, from the call to its last word.
//
// The turn ends at the first of: the handler's answer, its deadline, the person's wait ending (the
// person answered, or the raiser's own wait ran out), or the run being cancelled. Every way it can
// go wrong -- a throw, a lost reply, a deadline, an outcome nobody can read -- is `declined` with a
// reason, so a handler is never a new way for a task to end.
//
// **A hand-off** waits for its `final` until the earlier of its own `untilMs` and the turn's
// deadline. Past that the handler is told `deadline` and the turn ends, declined: a plain wait that
// ran out, never a failure.
//
// **A `resolved` on a permission question** -- straight away or as a hand-off's final -- is
// declined as `refused_by_guard`. The relay's type already rules it out; this is the second layer,
// for a handler that returned one anyway.

import type { Need, NeedDeclineReason, NeedFinal } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioNeedCancelReason, AutomationStudioNeedHandlerContext } from "../types.ts";
import { automationStudioNeedRace, automationStudioNeedSettled } from "./race.ts";
import type { AutomationStudioNeedChainEntry, AutomationStudioNeedHandlerTrace, AutomationStudioNeedPersonEnd } from "./types.ts";

/** How the turn ended: the trace for the record, and whether something outside the handler ended it. */
export type AutomationStudioNeedTurn = { trace: AutomationStudioNeedHandlerTrace; endedBy: "handler" | "person" | "cancelled" };

/** Every decline reason once; `satisfies` fails the build when `NeedDeclineReason` gains one this lacks. */
const REASONS: ReadonlySet<string> = new Set(
  Object.keys({
    not_for_me: true,
    unavailable: true,
    error: true,
    deadline: true,
    refused_by_guard: true,
    lost_reply: true,
    answered_elsewhere: true,
    cancelled: true,
    relayed: true
  } satisfies Record<NeedDeclineReason, true>)
);

export async function automationStudioNeedHandlerTurn(input: {
  entry: AutomationStudioNeedChainEntry;
  need: Need;
  /** The handler's method for this need's kind, called with its turn's context; absent declines as `not_for_me`. */
  call: ((context: AutomationStudioNeedHandlerContext) => Promise<unknown>) | undefined;
  now: () => number;
  /** Settles, saying how, when the person's wait ended. */
  person?: Promise<AutomationStudioNeedPersonEnd> | undefined;
  signal?: AbortSignal | undefined;
  /** True for a permission question: a `resolved` is refused. */
  refuseResolved: boolean;
}): Promise<AutomationStudioNeedTurn> {
  const { entry, need, now } = input;
  const started = now();
  const control = new AbortController();
  const trace = (outcome: "resolved" | "declined", reason: NeedDeclineReason | null): AutomationStudioNeedHandlerTrace => ({
    id: entry.id,
    level: entry.level,
    outcome,
    reason,
    ms: Math.max(0, now() - started)
  });
  if (!entry.handler) return { trace: trace("declined", "unavailable"), endedBy: "handler" };
  const call = input.call;
  if (!call || !entry.handler.kinds.includes(need.kind)) return { trace: trace("declined", "not_for_me"), endedBy: "handler" };
  const deadlineAtMs = started + entry.deadlineMs;
  const context: AutomationStudioNeedHandlerContext = { deadlineAtMs, signal: control.signal, now };
  const stops = { now, person: input.person, signal: input.signal };
  const first = await automationStudioNeedRace(automationStudioNeedSettled(() => call(context)), { ...stops, untilMs: deadlineAtMs });
  if (first.by !== "work") return interrupted(first);
  if (!first.settled.ok) return declined("error");
  const said: unknown = first.settled.value;
  if (!isHandOff(said)) return finished(said, "error");
  const final = await automationStudioNeedRace(automationStudioNeedSettled(() => said.final), { ...stops, untilMs: Math.min(said.untilMs, deadlineAtMs) });
  if (final.by !== "work") return interrupted(final);
  if (!final.settled.ok) return declined("lost_reply");
  return finished(final.settled.value, "lost_reply");

  function declined(reason: NeedDeclineReason): AutomationStudioNeedTurn {
    control.abort();
    return { trace: trace("declined", reason), endedBy: "handler" };
  }

  function interrupted(raced: { by: "deadline" } | { by: "person"; ended: AutomationStudioNeedPersonEnd } | { by: "cancelled" }): AutomationStudioNeedTurn {
    const why: AutomationStudioNeedCancelReason = raced.by === "person" ? raced.ended : raced.by;
    stopped(why);
    return { trace: trace("declined", why), endedBy: raced.by === "deadline" ? "handler" : raced.by };
  }

  function finished(value: unknown, unreadable: NeedDeclineReason): AutomationStudioNeedTurn {
    if (!isFinal(value)) return declined(unreadable);
    if (value.outcome === "declined") return declined(value.reason);
    if (input.refuseResolved) return declined("refused_by_guard");
    control.abort();
    return { trace: trace("resolved", null), endedBy: "handler" };
  }

  /** Tells the handler its turn is over. Its own failure to hear it changes nothing. */
  function stopped(why: AutomationStudioNeedCancelReason): void {
    control.abort();
    const handler = entry.handler;
    if (!handler?.cancel) return;
    void automationStudioNeedSettled(() => handler.cancel?.(need.needId, why));
  }
}

function isHandOff(value: unknown): value is { outcome: "handed_off"; untilMs: number; final: Promise<unknown> } {
  if (typeof value !== "object" || value === null) return false;
  const said = value as { outcome?: unknown; untilMs?: unknown; final?: unknown };
  return said.outcome === "handed_off" && typeof said.untilMs === "number" && Number.isFinite(said.untilMs) && typeof (said.final as { then?: unknown } | undefined)?.then === "function";
}

function isFinal(value: unknown): value is NeedFinal {
  if (typeof value !== "object" || value === null) return false;
  const said = value as { outcome?: unknown; reason?: unknown };
  if (said.outcome === "resolved") return true;
  return said.outcome === "declined" && typeof said.reason === "string" && REASONS.has(said.reason);
}
