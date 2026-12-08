import type { ComputeRouteAnswer } from "./types";

/** An answer for a success: the body is `{ ok: true, ...fields }`. */
export function answer(fields: Record<string, unknown>, status = 200): ComputeRouteAnswer {
  return { status, body: { ok: true, ...fields } };
}

/** An answer for a refusal: a stable `code` and one sentence written for the person. */
export function refused(status: number, code: string, error: string): ComputeRouteAnswer {
  return { status, body: { ok: false, code, error } };
}
