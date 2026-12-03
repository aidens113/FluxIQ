// What a person is told while a failing model is waited for. Core's own plain
// words: never a code, and never a word of the provider's or the model's.

/**
 * The sentence for a wait this long: the service not answering, its replies not
 * usable, or, with `cause`, asking it failing on this side. `cause` is the screened
 * account of what was thrown (`../failures/throw/words.ts`).
 */
export function automationStudioLlmModelWaitWords(waitMs: number, why: "no_answer" | "unusable" = "no_answer", cause?: string): string {
  const seconds = Math.max(1, Math.round(waitMs / 1000));
  const waiting = `I am waiting ${seconds} ${seconds === 1 ? "second" : "seconds"} and then asking again; Stop works at any time.`;
  if (cause !== undefined) return `Asking the model failed (${cause}), so ${waiting}`;
  return why === "unusable" ? `The model keeps answering in a way that cannot be used, so ${waiting}` : `The model service is not answering, so ${waiting}`;
}
