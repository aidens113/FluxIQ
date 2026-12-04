/**
 * The payload markers (`payload.status`) of a result that tells the reader
 * nothing about whether the act happened, because the answer to it was lost:
 *
 * - `interrupted`: the client lost the command in flight;
 * - `answer_not_kept`: the client received the command before and no longer
 *   holds what became of it;
 * - `unknown_not_lasting`: the client could not say what became of it, and the
 *   act was told to it as one that makes no lasting change.
 *
 * Whatever failure record comes with one, it is a word about making the act
 * again, never evidence that the act did nothing. Core reads a lasting act's
 * lost answer as `unknown`.
 */
export const CLIENT_GATEWAY_LOST_ANSWER_MARKERS = Object.freeze(["interrupted", "answer_not_kept", "unknown_not_lasting"] as const);
export type ClientGatewayLostAnswerMarker = (typeof CLIENT_GATEWAY_LOST_ANSWER_MARKERS)[number];
