import type { HandOffReply } from "../send/index.ts";
import { readHandOffAnswer, type HandOffAnswer } from "../answer.ts";

/**
 * What an endpoint's (non-5xx) answer means: 200 carries a last word or a hand-off, 202 only a
 * hand-off, any 4xx is declined, and every other status or an unreadable body is declined `error`.
 */
export function handOffReplyOutcome(reply: HandOffReply): HandOffAnswer {
  if (reply.status === 200 || reply.status === 202) {
    const answer = readHandOffAnswer(reply.body, true);
    if (answer !== undefined && (reply.status === 200 || answer.kind === "handed_off")) return answer;
    return { kind: "final", final: { outcome: "declined", reason: "error", note: `The endpoint's ${reply.status} answer did not read as a hand-off answer.` } };
  }
  if (reply.status >= 400 && reply.status < 500) return { kind: "final", final: { outcome: "declined", reason: "error", note: `The endpoint refused the hand-off (${reply.status}).` } };
  return { kind: "final", final: { outcome: "declined", reason: "error", note: `The endpoint answered with an unexpected status (${reply.status}).` } };
}
