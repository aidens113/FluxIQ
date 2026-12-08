// Waiting on a handler's work against everything that may end its turn first: its deadline, the
// person's wait ending, and the run being cancelled.

/** A piece of work's result, or what it threw, as a value: it never rejects. */
export type AutomationStudioNeedSettled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** What ended a wait. */
export type AutomationStudioNeedRaced<T, P> = { by: "work"; settled: AutomationStudioNeedSettled<T> } | { by: "deadline" } | { by: "person"; ended: P } | { by: "cancelled" };

/** setTimeout's largest delay; a later deadline is reached by re-arming. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** Runs `work`, catching a synchronous throw as well as a rejection. */
export function automationStudioNeedSettled<T>(work: () => Promise<T> | T): Promise<AutomationStudioNeedSettled<T>> {
  return Promise.resolve()
    .then(work)
    .then(
      (value): AutomationStudioNeedSettled<T> => ({ ok: true, value }),
      (error: unknown): AutomationStudioNeedSettled<T> => ({ ok: false, error })
    );
}

/** Whichever comes first: the work, the deadline, the person's wait ending (when given), or the run's cancellation. */
export function automationStudioNeedRace<T, P>(
  work: Promise<AutomationStudioNeedSettled<T>>,
  stops: { untilMs: number; now: () => number; person?: Promise<P> | undefined; signal?: AbortSignal | undefined }
): Promise<AutomationStudioNeedRaced<T, P>> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (raced: AutomationStudioNeedRaced<T, P>): void => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      stops.signal?.removeEventListener("abort", cancelled);
      resolve(raced);
    };
    const cancelled = (): void => end({ by: "cancelled" });
    if (stops.signal?.aborted) {
      end({ by: "cancelled" });
      return;
    }
    stops.signal?.addEventListener("abort", cancelled, { once: true });
    void work.then((settled) => end({ by: "work", settled }));
    void stops.person?.then((ended) => end({ by: "person", ended }));
    const arm = (): void => {
      if (done) return;
      const left = stops.untilMs - stops.now();
      if (left <= 0) {
        end({ by: "deadline" });
        return;
      }
      timer = setTimeout(arm, Math.min(left, LONGEST_TIMER_MS));
    };
    arm();
  });
}
