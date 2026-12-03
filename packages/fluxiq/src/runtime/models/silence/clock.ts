/**
 * How long a service may say nothing: calls `silent` once `limitMs` passes with nothing heard, and starts over each time
 * something is. It bounds the silence and never the call: a reply that keeps arriving is read to its end however long it
 * is, because a call cut off while it is being answered is paid for and has nothing to show, and is cut off again the
 * next time it is asked (t1131 finding 5).
 */
export function automationStudioProviderSilenceClock(limitMs: number, silent: () => void): { heard(): void; stop(): void } {
  let over = false;
  const fired = (): void => {
    over = true;
    silent();
  };
  let timer = setTimeout(fired, limitMs);
  return {
    heard() {
      if (over) return;
      clearTimeout(timer);
      timer = setTimeout(fired, limitMs);
    },
    stop() {
      over = true;
      clearTimeout(timer);
    }
  };
}
