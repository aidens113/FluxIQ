// A node's pace in one run: the least time between two successive starts of it.
//
// The user's rule (t378): when a trial meets a site's "you're going too fast"
// notice, the Flow must slow down, not only wait the notice out once. Lane D
// (`run-mv0fuual-f9e6f089`) showed nothing did: the page allowed three
// confirms per fifteen seconds, the run waited out the 4th press's refusal and
// pressed again, and walked straight into the 7th's, because no pass carried
// anything over from the one before.
//
// So a pace has two sources. A node may carry one (`metadata.paceMs`,
// `./pace-metadata.ts`). And a failure that carries a wait hint -- the
// producer's `retryAfterMs`, a transport's Retry-After, whatever the fault
// assessment read into `hintedWaitMs` -- raises the node's pace for the rest of
// the run, and each further hinted failure grows it by half again at least, up
// to `AUTOMATION_STUDIO_MAX_LEARNED_PACE_MS`. Nothing here reads a domain's
// code: a hint is a hint, from whichever producer.
//
// **What it rises to is the spacing the limit allows, not the one hint
// (t485).** A hint is how long until the site lets one more act through; lane D
// round 12 (`run-mv62icw0-070f88ad`, D1) learned 4.5 s from one where the page
// allowed three acts in 15 s, and playback was refused again. So the pace rises
// to the spacing this run's own starts and the refusal imply
// (`./sustainable-pace.ts`); only when no start explains the refusal -- the
// node's first act refused, say -- does it rise to the hint alone. The hint
// counts from the refusal, so its time is the caller's: when the refused
// attempt settled (`../step-loop/failed-attempt.ts`). Without one, it is the
// run's clock as `before` was handed it, which errs towards a longer pace. No
// limit a page states is read: no record reaching Core carries one.
//
// **A rate limit that stated no wait still slows the node (P6, CC8).** A page
// that refuses an act as too fast and says nothing about how long gives nothing
// to measure, so `learnUnhinted` raises the pace by half again, from a floor of
// a second, up to the same ceiling, and never below an authored pace. A rate
// limit that did state a wait (`retryAfterMs`, Retry-After) goes through
// `learn`, as before.
//
// The pace holds a node's *arrivals*, not the retries of one arrival: those
// wait under the defensive policy's own bound, which already honours the hint
// (`../graph-run.ts`), and pacing them too would wait the same hint twice.

import type { AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace, AutomationStudioNodePace } from "../index.ts";
import { automationStudioAuthoredPaceMs } from "./pace-metadata.ts";
import { automationStudioSustainablePaceMs } from "./sustainable-pace.ts";

/**
 * The longest pace a run learns from hints. It matches the longest hint the
 * runtime takes (`AUTOMATION_STUDIO_MAX_RETRY_HINT_MS`): a site that wants a
 * minute between presses is asking for something a pace can still give, and one
 * that wants more is not slowed further by the run on its own. An authored pace
 * is the author's, and is never cut to this.
 */
export const AUTOMATION_STUDIO_MAX_LEARNED_PACE_MS = 60_000;

/** How much a further hinted failure grows a pace that was already in force. */
const GROWTH = 1.5;

/** What a rate limit that stated no wait raises a node with no pace to: the site gave nothing to measure, so the run starts at a second and grows by half. */
const UNHINTED_FLOOR_MS = 1_000;

/** One start of a node, and whether the site refused it. */
type Start = { at: number; refused: boolean };

/**
 * One node's pace in the run. `starts` holds every start of the node in this
 * run, so a limit is inferred from all of them: the keeper is the run's own
 * (`../state/run-state.ts`) and is let go with the run. It once kept only the
 * latest 32 (t1131).
 */
type NodePaceState = { authoredMs?: number; paceMs: number; raisedCount: number; waitedMs: number; lastStartAt?: number; starts: Start[] };

/** The run's paces, one entry per node it met. */
export type AutomationStudioPaceKeeper = {
  /** Holds the node until its pace allows another start, and says what that cost; nothing when the node has no pace. */
  before(node: AutomationStudioFlowNode, now: () => number, wait: (ms: number) => Promise<void>): Promise<NonNullable<AutomationStudioNodeAttemptTrace["pace"]> | undefined>;
  /** Notes that the node was dispatched at `at`. */
  started(node: AutomationStudioFlowNode, at: number): void;
  /** Raises the node's pace after its latest start was refused at `refusedAt` with `hintMs` (header); answers the pace now in force when it rose. */
  learn(node: AutomationStudioFlowNode, hintMs: number, refusedAt?: number): number | undefined;
  /** Raises the node's pace after a rate limit that stated no wait (header, P6 CC8); answers the pace now in force when it rose. */
  learnUnhinted(node: AutomationStudioFlowNode, at?: number): number | undefined;
  /** Every node held to a pace, for the trace; nothing when none was. */
  summary(): AutomationStudioNodePace[] | undefined;
};

export function automationStudioPaceKeeper(): AutomationStudioPaceKeeper {
  const nodes = new Map<string, NodePaceState>();
  // The run's clock, as `before` is handed it: when a caller does not say when a refusal was answered (header).
  let clock: (() => number) | undefined;
  const stateOf = (node: AutomationStudioFlowNode): NodePaceState => {
    let state = nodes.get(node.id);
    if (!state) {
      const authoredMs = automationStudioAuthoredPaceMs(node);
      state = { ...(authoredMs === undefined ? {} : { authoredMs }), paceMs: authoredMs ?? 0, raisedCount: 0, waitedMs: 0, starts: [] };
      nodes.set(node.id, state);
    }
    return state;
  };
  return {
    async before(node, now, wait) {
      clock = now;
      const state = stateOf(node);
      if (!state.paceMs) return undefined;
      const dueMs = state.lastStartAt === undefined ? 0 : Math.max(0, Math.round(state.lastStartAt + state.paceMs - now()));
      if (dueMs > 0) {
        await wait(dueMs);
        state.waitedMs += dueMs;
      }
      return { inForceMs: state.paceMs, waitedMs: dueMs };
    },
    started(node, at) {
      const state = stateOf(node);
      state.lastStartAt = at;
      state.starts.push({ at, refused: false });
    },
    learn(node, hintMs, refusedAt) {
      if (!(Number.isFinite(hintMs) && hintMs > 0)) return undefined;
      const state = stateOf(node);
      // The start refused is the node's latest; the site let the others through.
      const latest = state.starts.at(-1);
      if (latest) latest.refused = true;
      const at = refusedAt ?? clock?.() ?? latest?.at;
      const letThrough = state.starts.filter((start) => !start.refused).map((start) => start.at);
      const sustainable = at === undefined ? undefined : automationStudioSustainablePaceMs({ letThrough, freeAt: at + hintMs });
      // A pace already in force was not enough, so it grows; the hint alone stands only when no start explains the refusal (header).
      const grown = Math.ceil(state.paceMs * GROWTH);
      const next = Math.max(state.authoredMs ?? 0, Math.min(AUTOMATION_STUDIO_MAX_LEARNED_PACE_MS, Math.max(sustainable ?? Math.round(hintMs), grown)));
      if (next <= state.paceMs) return undefined;
      state.paceMs = next;
      state.raisedCount += 1;
      return next;
    },
    learnUnhinted(node) {
      const state = stateOf(node);
      // The start refused is the node's latest; the site let the others through (as `learn` notes it).
      const latest = state.starts.at(-1);
      if (latest) latest.refused = true;
      const next = Math.max(state.authoredMs ?? 0, Math.min(AUTOMATION_STUDIO_MAX_LEARNED_PACE_MS, Math.max(UNHINTED_FLOOR_MS, Math.ceil(state.paceMs * GROWTH))));
      if (next <= state.paceMs) return undefined;
      state.paceMs = next;
      state.raisedCount += 1;
      return next;
    },
    summary() {
      const paced = [...nodes].filter(([, state]) => state.paceMs > 0).map(([nodeId, state]): AutomationStudioNodePace => ({
        nodeId,
        paceMs: state.paceMs,
        ...(state.authoredMs === undefined ? {} : { authoredMs: state.authoredMs }),
        ...(state.raisedCount > 0 ? { learnedMs: state.paceMs } : {}),
        raisedCount: state.raisedCount,
        waitedMs: state.waitedMs
      }));
      return paced.length ? paced : undefined;
    }
  };
}
