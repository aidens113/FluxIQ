// What progress is, in one place (t1131 findings 2, 3 and 7; user, 2026-10-02: "if
// it keeps looping back to the same step and not progressing enough times, it
// should count as failed"). A pass of a loop makes progress when it stores a row
// no earlier pass of that loop stored, or reaches a state that loop has not been
// in (`./loop-progress.ts`); coming back to a state it was in is none, and
// neither is a pass nothing was seen of. The engine keeps it for each frame of a
// run (`./frame-progress.ts`): its loops' failing (`../repeat-progress/`), the
// steps a run may take (`../iteration-allowance.ts`) and how often a run may be
// sent back to one place (`../state-routing/progress-guard.ts`) all read it
// there, and a build's test of a repeat keeps its own
// (`runtime/llm/node-tools/replay/span.ts`).
export { AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS } from "./max-steps-without-progress.ts";
export { AUTOMATION_STUDIO_MAX_UNSEEN_PASSES } from "./max-unseen-passes.ts";
export { automationStudioProgressDigest } from "./digest.ts";
export { AutomationStudioFrameProgress, type AutomationStudioProgressView, type AutomationStudioStepProgress } from "./frame-progress.ts";
export { AutomationStudioLoopProgress, type AutomationStudioPassStep } from "./loop-progress.ts";
export { AutomationStudioOwnMaking, type AutomationStudioSettledRun } from "./own-making.ts";
export { automationStudioRowOwnFields } from "./row-own-fields.ts";
export { automationStudioStateDigest } from "./state-digest.ts";
