// A call to the target, waited for only until the service closes (`./close.ts`). Nothing is sent once it has started
// to close. A call already sent is let go when it does: its answer, should it ever come, goes nowhere, so nothing of
// the closed service acts on it or writes it. The call's own act gate settles it as one that may have landed.

/** `execute`, refused once `closing` has aborted and let go when it does (header). With no signal, `execute` itself. */
export function automationStudioTaskAttemptUntilClosing<Call, Answer>(closing: AbortSignal | undefined, execute: (call: Call) => Promise<Answer>): (call: Call) => Promise<Answer> {
  if (!closing) return execute;
  return async (call) => {
    if (closing.aborted) throw closing.reason;
    let stop: () => void = () => undefined;
    const stopped = new Promise<never>((_resolve, reject) => {
      stop = () => reject(closing.reason);
      closing.addEventListener("abort", stop, { once: true });
    });
    const sent = execute(call);
    // An answer or a failure after the call was let go is nobody's: it must not surface as unhandled.
    void sent.catch(() => undefined);
    try {
      return await Promise.race([sent, stopped]);
    } finally {
      closing.removeEventListener("abort", stop);
    }
  };
}
