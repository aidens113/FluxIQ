import type { JsonObject, JsonValue } from "../../../core.ts";
import type { EnvironmentActionCall, EnvironmentActionReply } from "../action/index.ts";
import type { EnvironmentView } from "../../view.ts";
import type { EnvironmentRecordedRead } from "./read.ts";

/**
 * What an environment says of its own recordings, for Core to walk a Flow over
 * one with no client. Every member is optional. Core reads the rest from the
 * recording: the view each command was sent on and the view it led to, what
 * changed between them, and which node each target is. Each member says the one
 * thing those facts cannot, and what Core does without it.
 */
export type EnvironmentTrace = {
  /**
   * Where a view stands, as text. Two views in one place may differ in what
   * they hold (a clock, a counter), and nothing recorded says which differences
   * do not make another place. Without it, a place is the whole view, so any
   * difference is another place: a Flow may get a gap, never a wrong answer.
   */
  place?: (view: EnvironmentView) => string;
  /**
   * Whether a call only changes which view is in front, and nothing in the
   * environment itself: `absolute` when it names where it goes and may be made
   * from anywhere, `relative` when it goes from where it stands. A view that
   * changed looks the same whether the call moved or acted. A Flow may leave a
   * move out; it may never leave out an act. A lasting call is never a move,
   * whatever this says. Without it, every call that does not return data acts.
   */
  viewMove?: (call: EnvironmentActionCall) => "absolute" | "relative" | undefined;
  /**
   * The parameters that make one call the same as another, when some say
   * nothing of what it does (how long to wait, what else to report). Targets are
   * never removed by it: Core compares them by identity. Without it, every
   * parameter counts.
   */
  comparedParams?: (call: EnvironmentActionCall) => JsonObject;
  /**
   * How long a call waits for its answer, in milliseconds, when one of its
   * parameters says so. A recorded answer then stands only for a call that would
   * have waited for it. Without it, waits are not compared.
   */
  waitMs?: (call: EnvironmentActionCall) => number | undefined;
  /**
   * Whether a reply says its act was not made, or changed nothing, where the
   * view cannot show it (the view changed for another reason). Core already reads
   * an act whose view is exactly as it was before it, with no other effect it
   * could have had unseen, as one that changed nothing.
   */
  changedNothing?: (reply: EnvironmentActionReply) => boolean;
  /**
   * A data read the recording holds no answer for, computed from recorded reads
   * of the same action in the same state: the one it came from, by its place in
   * `recorded`, and its data. Only the environment knows what its read parameters
   * keep. Without it, or on `undefined`, the read is a gap.
   */
  computeRead?: (call: EnvironmentActionCall, recorded: readonly EnvironmentRecordedRead[]) => { from: number; data: JsonValue } | undefined;
};
