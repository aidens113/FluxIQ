// The work header's one line while FluxIQ works: "Step 3 of 7 · Waiting for the
// page to finish loading… 3s of 10s". A wait says what it waits for, ends in an
// ellipsis, and shows how long it has lasted once that is two seconds; an act
// ("Pressing “Next page” · 4s") shows its time after two seconds too. Pure: the
// caller says what time it is, so the line ticks with the header's own clock.

import type { ActivityDisplay } from "fluxiq/ui";
import { formatElapsed } from "./format-elapsed.ts";

/** The live status the line reads: the display's, with the run's step before it. */
export type StatusLine = {
  /** "Step 3 of 7", or "". */
  readonly step: string;
  readonly kind: NonNullable<ActivityDisplay["status"]>["kind"];
  readonly text: string;
  readonly sinceMs: number;
  readonly seconds?: number;
};

/** How long a status lasts before its time is shown. */
export const STATUS_TIMER_AFTER_MS = 2_000;

/** The line in two parts: the words, which a screen reader hears, and the ticking time after them, which it does not. */
export type StatusLineParts = { readonly words: string; readonly timer: string };

/** The line for `status` at time `now` (ms). */
export function statusLineParts(status: StatusLine, now: number): StatusLineParts {
  const waits = status.kind !== "acting" && status.kind !== "starting";
  const lasted = Math.max(0, now - status.sinceMs);
  const elapsed = status.kind !== "starting" && lasted >= STATUS_TIMER_AFTER_MS ? formatElapsed(lasted) : "";
  const of = elapsed !== "" && status.seconds !== undefined && status.seconds > 0 ? ` of ${formatElapsed(status.seconds * 1000)}` : "";
  const said = waits ? `${status.text}…` : status.text;
  return {
    words: [status.step, said].filter(Boolean).join(" · "),
    timer: elapsed === "" ? "" : waits ? ` ${elapsed}${of}` : ` · ${elapsed}`
  };
}

/** The whole line as one string. */
export function statusLineText(status: StatusLine, now: number): string {
  const { words, timer } = statusLineParts(status, now);
  return `${words}${timer}`;
}
