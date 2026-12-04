// The task attempts one service is running, each with its whole build (`./track.ts`), reached by the service object itself (as `../attempt-store/store-of.ts`):
// `service.ts` has a line limit, so it keeps no field for this.
//
// `closing` is aborted when the service starts to close (`./close.ts`): every attempt hears it through its own
// cancellation (`./closing-cancellation.ts`) and stops where it stands. `closed` is set once every attempt that was
// running has stopped, and from then on nothing an attempt of this service writes may land (`../run-acts/act-writes.ts`).

export type AutomationStudioTaskAttemptsHeld = {
  running: Set<Promise<unknown>>;
  closing: AbortController;
  closed: boolean;
};

const HELD = new WeakMap<object, AutomationStudioTaskAttemptsHeld>();

/** The service's attempts, made on first ask: the whole service's, whichever attempt asks (`./held-of.ts` is what one attempt reads). */
export function automationStudioServiceTaskAttemptsOf(owner: object): AutomationStudioTaskAttemptsHeld {
  const known = HELD.get(owner);
  if (known) return known;
  const made: AutomationStudioTaskAttemptsHeld = { running: new Set(), closing: new AbortController(), closed: false };
  HELD.set(owner, made);
  return made;
}
