import { environmentTextScreen, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFailureRecord } from "@fluxiq/contracts/automation";

/** The parts of an answer that are a client's own words. */
type ClientText = { message?: string | undefined; error?: string | undefined; failure?: AutomationStudioFailureRecord | undefined };

/**
 * A client's answer with its own words as anyone may read them: the one
 * screening every place a client's words reach model evidence goes through (a
 * live call, a replayed step, the no-model dispatcher, failure records).
 *
 * Where a text repeats a held secret (`environmentClientHeldValues`) as a whole
 * token or run of tokens, that span alone is replaced, and the rest of what the
 * client said stands: `message`, a failure's `expected` and `actual`. A machine
 * code (`error`, a failure's `code`) has no words to keep, so one that repeats a
 * secret becomes `code`, the result's own, and stays a code Core can read. Text
 * that repeats none is kept exactly as it is, and every other field passes
 * through: an answer's `data` is what the client captured, and is never read here.
 */
export function screenEnvironmentClientAnswer<Answer extends ClientText>(answer: Answer, held: EnvironmentHeldValues, code: string): Answer {
  const { message, error, failure } = answer;
  const screen = environmentTextScreen(held, [message, error, failure?.code, failure?.expected, failure?.actual]);
  const machine = (value: string): string => (screen.repeats(value) ? code : value);
  const screened: ClientText = { ...answer };
  if (typeof message === "string") screened.message = screen.screened(message);
  if (typeof error === "string") screened.error = machine(error);
  if (failure !== undefined) {
    screened.failure = {
      ...failure,
      ...(typeof failure.code === "string" ? { code: machine(failure.code) } : {}),
      ...(typeof failure.expected === "string" ? { expected: screen.screened(failure.expected) } : {}),
      ...(typeof failure.actual === "string" ? { actual: screen.screened(failure.actual) } : {})
    };
  }
  return screened as Answer;
}
