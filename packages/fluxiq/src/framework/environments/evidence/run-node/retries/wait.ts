import type { EnvironmentViewStore } from "../../../views/index.ts";

/**
 * A wait between attempts: until `ready` holds of what a client has newly
 * reported, or until Core's retry policy says to try anyway (`ms`), or the call
 * is cancelled. Nothing is polled: `ready` is asked as each view is kept. With
 * no `ready` the policy's wait is the whole of it.
 */
export function environmentRetryWait(store: EnvironmentViewStore, ready: (() => boolean) | undefined, ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || ready?.() === true) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const stopListening = ready === undefined ? undefined : store.onKept(() => {
      if (ready()) end();
    });
    const timer: ReturnType<typeof setTimeout> = setTimeout(end, ms);
    (timer as { unref?: () => void }).unref?.();
    signal?.addEventListener("abort", end, { once: true });
    function end(): void {
      clearTimeout(timer);
      stopListening?.();
      signal?.removeEventListener("abort", end);
      resolve();
    }
  });
}
