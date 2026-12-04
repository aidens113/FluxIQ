// How many times in a row a run's asks of one kind ran out of time with no sign of a reply on its way.
//
// A provider that says nothing of its progress is bounded by one clock over the
// whole call, because nothing else can tell a slow reply from none
// (`./call.ts`). A reply that takes longer than that clock would run out of it
// every time it is asked for, so the run counts them, and after several in a row
// waits for the person rather than paying for the same thing again
// (`./limits.ts`). An answer, or any other failure, starts the count over.
//
// **By run and by kind of ask.** The run is whatever its spend is held on (its
// purse, else its pacing), and lives as long as it. A judge's asks are counted
// apart from the decisions': an answered decision says nothing of whether the
// judge's reply can ever arrive in time.

export type AutomationStudioLlmTimeoutsInARow = {
  /** One more, and how many that makes. */
  timedOut(): number;
  /** How many there are. */
  count(): number;
  /** Something else happened, or the person has been told: the count starts over. */
  over(): void;
};

const runs = new WeakMap<object, Map<string, number>>();

/** The count for `asked`, the kind of ask, in `run`; nothing to count on without a run. */
export function automationStudioLlmTimeoutsInARow(run: object | undefined, asked: string): AutomationStudioLlmTimeoutsInARow | undefined {
  if (!run) return undefined;
  const counts = runs.get(run) ?? new Map<string, number>();
  runs.set(run, counts);
  const count = (): number => counts.get(asked) ?? 0;
  return {
    timedOut() {
      counts.set(asked, count() + 1);
      return count();
    },
    count,
    over() {
      counts.delete(asked);
    }
  };
}
