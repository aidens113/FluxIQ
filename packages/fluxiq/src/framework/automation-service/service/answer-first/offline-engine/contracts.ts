// What the offline engine answers (t1114, interfaces I-7): the Flow run against each of its
// recordings, per recording and per step. A pass says only that the Flow fits that recording;
// it never proves a Flow live (`@fluxiq/contracts` task-attempts `trust.ts`).

import type { AutomationStudioTaskAttemptSimulation } from "@fluxiq/contracts/automation";

/** One step of the Flow as one recording answered it. */
export type AutomationStudioAnswerFirstOfflineStep = {
  /** The step's number in the draft. */
  step: number;
  label?: string | undefined;
  actionId?: string | undefined;
  target?: string | undefined;
  /** `not_covered`: the run never reached the step on this recording, so the recording says nothing of it. */
  status: "passed" | "failed" | "not_covered";
  /** The failure code when this step failed. */
  code?: string | undefined;
  /** Core's own words for why it failed or was not covered; never a recorded value. */
  why?: string | undefined;
  /** The rows the step put out in the simulated run, where it puts out rows. */
  rowsOut?: number | undefined;
};

/**
 * One recording's answer.
 *
 * - `passed`: the Flow walked the recording with no gap, did every act it did, read the rows it
 *   read, and the recording's own result was confirmed;
 * - `failed`: the run left the recording (a gap: a command it holds no answer for), skipped an act
 *   it did, read other rows, or stopped;
 * - `not_covered`: it fitted, but the recording cannot vouch for it (its own result was never
 *   confirmed, or it holds no result), so there is nothing to repair;
 * - `not_run`: the engine could not run the Flow on it; `why` says what stopped it.
 */
export type AutomationStudioAnswerFirstOfflineRecordingResult = {
  recordingId: string;
  place: string;
  route: "explore" | "repair";
  at: number;
  /** Whether this is the attempt's own recording, not yet saved. */
  current: boolean;
  status: "passed" | "failed" | "not_covered" | "not_run";
  why?: string | undefined;
  /** It does not hold its run's whole way, so no Flow was run on it: it is `not_covered`, and says nothing of the Flow either way. */
  part?: true | undefined;
  steps: AutomationStudioAnswerFirstOfflineStep[];
};

/** The engine's answer over every counted recording. */
export type AutomationStudioAnswerFirstOfflineReport = {
  recordings: AutomationStudioAnswerFirstOfflineRecordingResult[];
  passed: number;
  failed: number;
  notCovered: number;
  notRun: number;
  /** The attempt's `simulation` verdict this report makes: `failed` with any failure, `passed` only when every recording that holds its run's whole way passed, and there is one. */
  verdict: Exclude<AutomationStudioTaskAttemptSimulation["verdict"], "not_run">;
  /** Steps that failed on some recording, each counted once: the slot's `flags`. */
  flags: number;
  /** Model calls made while the engine ran: zero, or the run fails loudly (`./zero-calls.ts`). */
  providerCalls: number;
};

/** Which steps of the Flow a run covers and answers: from the first, to the last unless `to` is given. */
export type AutomationStudioAnswerFirstOfflineRange = { from?: number | undefined; to?: number | undefined };
