// `recoveryContext`: the shape of the one domain-neutral description of a
// runtime failure that an adaptation records. The builder that assembled it
// for a failed run went with `runRuntimeSession`, its only caller (t1114 B8b);
// what stays is the record's shape, which stored adaptations and their readers
// still carry.

import type { JsonObject } from "../../../core/index.ts";

/**
 * Every section, in the order the context carries them. The order is the
 * contract: it is the order a reader may assume. Nothing is dropped for size.
 *
 * `recent_nodes` overlaps the packet's own `recentActions`, deliberately. The
 * packet's list is the last twelve *attempts* with their statuses and failure
 * categories; this is the ordered chain of nodes that actually succeeded before
 * the failure, and it is here so that `recoveryContext` is readable on its own
 * by the recovery plan and by the adaptation that records it. It is next to
 * last in priority precisely because the packet already says most of it.
 *
 * `recovered_failures` is its counterpart and ranks far higher, because what a
 * run survived is evidence about the page and what it walked past is not. It
 * sits immediately behind `recovery_candidates`: the same kind of fact -- what
 * the recovery had to work with -- one step wider than the failure being
 * repaired.
 *
 * `flow_graph` and `step_parameters` sit *after* the two transition sections
 * and before everything else, and where they sit is the whole of how one fixed
 * list serves two entry points. A failed step is repaired from what the step
 * expected and what it got, so the transitions come first and nothing about
 * that reading changed. A refuted *result* has no transition comparison at all
 * -- every step did what it said -- so both transition sections are absent, and
 * these two arrive immediately behind the failure record, which is where a
 * repair that must rewrite the Flow needs them. No ranking is computed and no
 * section moves: the same list reads differently only because a different run
 * produced different sections.
 */
export const AUTOMATION_STUDIO_RECOVERY_CONTEXT_SECTIONS = [
  "failure",
  "expected_transition",
  "actual_transition",
  "flow_graph",
  "step_parameters",
  "state_diff",
  "failed_target",
  "recovery_candidates",
  "recovered_failures",
  "subflow",
  "route_context",
  "known_adaptations",
  "recent_nodes",
  "recording_context"
] as const;

export type AutomationStudioRecoveryContextSection = typeof AUTOMATION_STUDIO_RECOVERY_CONTEXT_SECTIONS[number];

/**
 * Why a section is not in the context.
 *
 * `absent` means the run never produced it -- no state diff was captured, the
 * failure was not inside a subflow, no adaptation matched. `withheld` means it
 * existed and carried a secret-shaped value or a raw-payload key, so Core
 * refused to carry it. There is no size reason: no section is dropped to fit.
 *
 * Two reasons rather than one flag, because collapsing them makes
 * a context that lost its evidence indistinguishable from one that never had
 * any -- which is the failure this whole record exists to prevent. In
 * particular a refusal must never read as an absence: "the host captured no
 * state diff" and "the state diff carried something Core will not pass on" are
 * different problems with different answers.
 */
export type AutomationStudioRecoveryContextOmissionReason = "absent" | "withheld";

export type AutomationStudioRecoveryContextOmission = {
  section: AutomationStudioRecoveryContextSection;
  reason: AutomationStudioRecoveryContextOmissionReason;
  /** Always zero: an absent section cost nothing and a withheld one is not measured. */
  byteCount: number;
};

export type AutomationStudioRuntimeRecoveryContext = {
  schemaVersion: "automation-studio.recovery-context.v1";
  /** Only the sections that made it. Keyed by section name so a reader never positionally indexes them. */
  sections: Partial<Record<AutomationStudioRecoveryContextSection, JsonObject>>;
  /** The included sections in order, with what each one costs. */
  included: Array<{ section: AutomationStudioRecoveryContextSection; byteCount: number }>;
  /** Every other section, with the reason. `included` and `omitted` together name every section, always. */
  omitted: AutomationStudioRecoveryContextOmission[];
  /** The whole context's serialized size. A measurement, never a limit. */
  byteCount: number;
};
