import type { UsageRouteAnswer } from "./types";

/** Maps a spending-limit refusal or bad input to its answer; anything else is rethrown for the route's own 500. */
export function spendingErrorAnswer(error: unknown): UsageRouteAnswer {
  if (error instanceof Error && error.name === "SpendingLimitError") {
    const code = (error as Error & { code?: string }).code;
    if (code === "not-found") return { status: 404, body: { ok: false, code: "spending.not_found", error: "There is no such spending limit." } };
    if (code === "duplicate") return { status: 409, body: { ok: false, code: "spending.duplicate", error: "That key already has a limit for that team or person. Change it instead." } };
  }
  if (error instanceof TypeError) return { status: 400, body: { ok: false, code: "spending.invalid", error: error.message } };
  throw error;
}
