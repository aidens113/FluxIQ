import type { NeedDeclineReason, NeedFinal } from "@fluxiq/contracts/fluxnode";

/** What an endpoint may say about a need: a last word, or that it has taken the need until `untilMs`. */
export type HandOffAnswer = { kind: "final"; final: NeedFinal } | { kind: "handed_off"; untilMs: number | undefined };

/** The reasons an outside endpoint may give for declining; the rest are the chain's own. */
const OUTSIDE_DECLINE_REASONS: ReadonlySet<NeedDeclineReason> = new Set<NeedDeclineReason>(["not_for_me", "unavailable", "relayed"]);

/** The longest note an endpoint may send. A note is a short line for records and the person, so a longer one is a malformed answer. */
const NOTE_CHARACTER_LIMIT = 1000;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** The note, `null` when there is none, or `undefined` when it is not a note. */
function noteOf(value: Record<string, unknown>): string | null | undefined {
  const note = value.note;
  if (note === undefined || note === null) return null;
  return typeof note === "string" && note.length <= NOTE_CHARACTER_LIMIT ? note : undefined;
}

/**
 * Reads an endpoint's answer, from its response or its callback, as untrusted JSON:
 * `{ outcome: "resolved", note? }`, `{ outcome: "declined", reason?, note? }` (reason one of
 * `not_for_me`, `unavailable`, `relayed`; `not_for_me` when absent) or, only where
 * `allowHandedOff`, `{ outcome: "handed_off", untilMs? }`. Anything else is `undefined`.
 */
export function readHandOffAnswer(text: string, allowHandedOff: boolean): HandOffAnswer | undefined {
  const value = parsed(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  const note = noteOf(fields);
  if (note === undefined) return undefined;
  const withNote = note === null ? {} : { note };
  if (fields.outcome === "resolved") return { kind: "final", final: { outcome: "resolved", ...withNote } };
  if (fields.outcome === "declined") {
    const reason = fields.reason ?? "not_for_me";
    if (typeof reason !== "string" || !OUTSIDE_DECLINE_REASONS.has(reason as NeedDeclineReason)) return undefined;
    return { kind: "final", final: { outcome: "declined", reason: reason as NeedDeclineReason, ...withNote } };
  }
  if (fields.outcome === "handed_off" && allowHandedOff) {
    const untilMs = fields.untilMs;
    if (untilMs === undefined || untilMs === null) return { kind: "handed_off", untilMs: undefined };
    return typeof untilMs === "number" && Number.isFinite(untilMs) ? { kind: "handed_off", untilMs } : undefined;
  }
  return undefined;
}
