// What a plan step with no witness is noted with, and how a permission check carries those notes (t791 fix 2).
// The reach and resource answers a candidate build asked here went with that build (t1114 B8b).

import type { AutomationStudioSiteResetCanMeet } from "../../reset-answers/index.ts";

/** The note a plan step is given at submission when it has no witness: `canMeet`, and the builder's words for it. */
export type AutomationStudioSiteResetStepGap = { canMeet: AutomationStudioSiteResetCanMeet; instruction: string };

/** A plan step put to the step door: its node's key, and the gap filled in when it has no witness (an out slot, so wrappers that forward the call need no change). */
export type AutomationStudioSiteResetStepAsk = { ref: string; gap?: AutomationStudioSiteResetStepGap };

/** What the permission check a plan step is resolved under carries beside it: the nodes noted with no witness by their `<subflow>.<node>` key (`action-permissions.ts`, `planStep`), which a submission reads. */
export type AutomationStudioPlanStepGaps = { gaps?(): ReadonlyMap<string, AutomationStudioSiteResetStepGap> };
