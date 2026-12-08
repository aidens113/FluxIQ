import type { AutomationStudioHandOffs } from "../hand-offs/index.ts";
import { readHandOffAnswer } from "../answer.ts";

/** A callback as it arrived: the hand-off id from its path, its `Authorization` and `FluxIQ-Signature` headers, and its body exactly as sent. */
export type HandOffCallbackInput = { handOffId: string; authorization: string | null | undefined; signature: string | null | undefined; rawBody: string };

/** What to answer the endpoint. */
export type HandOffCallbackAnswer = { status: number; body: { status: "settled" | "already_settled" } | { error: string } };

const BEARER = /^Bearer\s+(\S+)\s*$/iu;

function refused(status: number, error: string): HandOffCallbackAnswer {
  return { status, body: { error } };
}

/**
 * Settles a hand-off from its endpoint's callback, framework-free. Both a bearer token (the
 * single-use one sent with the request) and a `FluxIQ-Signature` made with the registration's
 * secret within five minutes of this engine's clock are required.
 *
 * 200 `settled`; 200 `already_settled` for a repeat of the same outcome; 409 for a different
 * outcome after the first; 410 when the hand-off is no longer open (its time ran out, the need was
 * answered elsewhere, or the run ended); 401 for a missing or wrong token or signature; 400 for a
 * body that is not `{ outcome: "resolved" | "declined", reason?, note? }`, and for `resolved` on a
 * permission question, which only a person answers.
 */
export function settleAutomationStudioHandOff(handOffs: AutomationStudioHandOffs, input: HandOffCallbackInput): HandOffCallbackAnswer {
  const token = BEARER.exec(input.authorization ?? "")?.[1];
  if (token === undefined) return refused(401, "A bearer token is required.");
  const checked = handOffs.authenticate(input.handOffId, token, input.signature, input.rawBody);
  if (!checked.ok) {
    return checked.why === "unknown" ? refused(410, "This hand-off is no longer open.") : refused(401, "The token or the signature does not match this hand-off.");
  }
  const answer = readHandOffAnswer(input.rawBody, false);
  if (answer === undefined || answer.kind !== "final") return refused(400, "The body must be { outcome: \"resolved\" | \"declined\", reason?, note? }.");
  if (checked.permission && answer.final.outcome === "resolved") return refused(400, "A permission question is answered only by a person; a handler may decline or relay it.");
  const settled = handOffs.settle(input.handOffId, answer.final);
  if (settled === "settled" || settled === "already_settled") return { status: 200, body: { status: settled } };
  if (settled === "conflict") return refused(409, "This hand-off was already settled with a different outcome.");
  return refused(410, "This hand-off is no longer open.");
}
