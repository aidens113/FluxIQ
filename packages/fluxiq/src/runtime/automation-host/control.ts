// The shapes run control shares across its directory: what a person can ask of
// a live run, what the run reports back, and the gate the executor waits at.
//
// Nothing here imports the executor. The executor imports the gate type from
// this directory, so the dependency runs one way: run control knows nothing of
// graphs, nodes or traces, only of "a place between two steps".

import type { JsonValue } from "../../core/index.ts";

/**
 * Where a live run stands with respect to a person.
 *
 * - `running`: FluxIQ is driving and nothing is asked of it.
 * - `pause_requested`: a pause was asked while a step was in flight. The step
 *   finishes -- a click is never cut in half -- and the run holds at the next
 *   checkpoint.
 * - `paused`: the run is held between two steps. Nothing is dispatched to the
 *   page until it is resumed or stopped.
 */
export type AutomationStudioRunControlState = "running" | "pause_requested" | "paused";

/**
 * Who has the page while a run is held. `fluxiq` is a plain pause: the person
 * asked the run to wait. `person` is a takeover: the person is acting on the
 * page, and FluxIQ must not touch it until control is returned.
 */
export type AutomationStudioRunControlHolder = "fluxiq" | "person";

/** What the run is doing while it runs, as far as a person needs to know. */
export type AutomationStudioRunControlPhase = "executing" | "adapting";

/**
 * One thing that happened to a run's control, in order. `parked` is a hold that
 * lasted as long as its host allows one: the host took its place back, and the
 * run parked with what it kept.
 */
export type AutomationStudioRunControlEvent =
  | { kind: "pause_requested"; at: number; holder: AutomationStudioRunControlHolder; reason?: string }
  | { kind: "paused"; at: number; holder: AutomationStudioRunControlHolder; nodeId: string; step: number }
  | { kind: "resumed"; at: number; nodeId?: string; afterManualAction: boolean; note?: string }
  | { kind: "stopped_while_paused"; at: number; nodeId: string }
  | { kind: "parked"; at: number; nodeId: string };

/** How many of each event a run's control has seen. */
export type AutomationStudioRunControlEventCounts = Record<AutomationStudioRunControlEvent["kind"], number>;

/**
 * A live run's control, as any surface reads it. `nodeId` and `step` name the
 * node the run is held *before*: it has not executed on this arrival, and it is
 * the first thing the run does when it resumes.
 */
export type AutomationStudioRunControlSnapshot = {
  projectId: string;
  runId: string;
  state: AutomationStudioRunControlState;
  holder: AutomationStudioRunControlHolder | null;
  phase: AutomationStudioRunControlPhase;
  /** Set while paused: the node the run will execute first when it resumes. */
  nodeId?: string;
  step?: number;
  requestedAt?: number;
  pausedAt?: number;
  reason?: string;
  /** The last node the run reached, paused or not. */
  lastNodeId?: string;
  /** Every event so far, counted. */
  counts: AutomationStudioRunControlEventCounts;
  /** The latest events, oldest first: never all of them, so a snapshot does not grow with how often a run was held. */
  history: AutomationStudioRunControlEvent[];
};

/**
 * What a look at the step's list row came to, just before the step
 * (`engine/automation/target-reacquire/row-recheck.ts`).
 *
 * - `no_row`: the step is handed no list row.
 * - `done`: the run already completed this row's act, so the step will not act.
 * - `found`: the row stands, and is the pass's row from here on. `parameters` and
 *   `inputs` are what the step would be given now, for a gate that asks the page
 *   about its control on this row.
 * - `gone`: the list was read again and the row is not in it.
 * - `unmatched`: the fresh list does not say which row it is.
 * - `unavailable`: the list could not be read again, or may not be: a step that
 *   could change something is never run for this.
 */
export type AutomationStudioRunCheckpointRow =
  | { outcome: "no_row" | "done" | "gone" }
  | { outcome: "found"; parameters: Readonly<Record<string, JsonValue>>; inputs: Readonly<Record<string, JsonValue>> }
  | { outcome: "unmatched" | "unavailable"; reason: string };

/** Where the executor is when it asks whether it may go on. */
export type AutomationStudioRunCheckpoint = {
  nodeId: string;
  step: number;
  /**
   * Looks at the step's list row now, if it has one. Nothing happens unless a gate
   * calls it, so a gate that reads only the two fields above runs as it always has.
   * It costs a read of the page, and never rejects.
   */
  recheckRow?(): Promise<AutomationStudioRunCheckpointRow>;
};

/**
 * How a held run was let go. `resume` goes on from the node it held before;
 * `stop` lets go of what the run was doing, with `message` -- a run stopped while
 * held, or one whose host took its place back and which parks.
 */
export type AutomationStudioRunCheckpointOutcome =
  | { outcome: "resume"; afterManualAction: boolean }
  | { outcome: "stop"; message: string };

/**
 * The seam the executor waits at, once per step, before it executes a node.
 *
 * `checkpoint` returns `null` synchronously when the run may go straight on, so
 * an unpaused run pays no await and no scheduling change. Otherwise it returns
 * a promise that settles when the run is let go, and never rejects.
 */
export type AutomationStudioRunControlGate = {
  checkpoint(at: AutomationStudioRunCheckpoint): Promise<AutomationStudioRunCheckpointOutcome> | null;
  /**
   * Who has the page while the run is held, read straight after a checkpoint
   * that held it, so the run can say "you have the page" only for a takeover.
   * Null while the run is not held. Optional: a gate that cannot say is read
   * as a plain pause.
   */
  heldBy?(): AutomationStudioRunControlHolder | null;
  /**
   * Whether the hold just made is the gate's own short check rather than a person's
   * pause, read as `heldBy` is. Such a hold is not said to anybody. Optional: a gate
   * that cannot say holds out loud.
   */
  heldQuietly?(): boolean;
};
