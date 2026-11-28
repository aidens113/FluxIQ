// Barrel for Automation Studio's live activity stream: the hub a build or run
// publishes to, the scope that says which unit of work an emission belongs to,
// the emitters, the evidence-loop observer, and the model's stated reason kept
// beside each decision; which run the current context belongs to, and which
// of a build's agents it works for; and the project cards the supervisor's
// work is told with.
export { automationStudioActivityAskPort, automationStudioActivityAskResolution, emitAutomationStudioActivityAskResolved, emitAutomationStudioActivityClearedWait, emitAutomationStudioActivityWaitedOut, emitAutomationStudioActivityWaitingOnAsk } from "./ask/index.ts";
export { currentAutomationStudioActivityAgent, runWithAutomationStudioActivityAgent } from "../activity/index.ts";
export { bindAutomationStudioActivityRun } from "../activity/index.ts";
export { boundedAutomationStudioActivity } from "../activity/index.ts";
export { emitAutomationStudioAttemptEnded } from "./attempt-ending.ts";
export { AUTOMATION_STUDIO_BUILD_REQUEST_MAX_CHARS, emitAutomationStudioBuildRequest, withAutomationStudioBuildActivity } from "./build.ts";
export { automationStudioActivityDecisionReason } from "./decision-reason.ts";
export { automationStudioActivityFoldedReason } from "./folded-reason.ts";
// The reason a refusal given again carries in place of its cause, published
// here so a domain that gives it reaches the one word Core reads (t728).
export { AUTOMATION_STUDIO_REPEATED_ANSWER_REASON } from "@fluxiq/contracts/automation";
export type { AutomationStudioActivityEmission, AutomationStudioActivityFrame, AutomationStudioActivityInput, AutomationStudioActivityListener, AutomationStudioActivityScope, AutomationStudioActivitySnapshot } from "../activity/index.ts";
export { automationStudioActivityHub } from "../activity/index.ts";
export { emitAutomationStudioActivity } from "../activity/index.ts";
export { automationStudioActivityHold } from "./hold.ts";
export { AutomationStudioActivityHub } from "../activity/index.ts";
export { automationStudioActivityInBuild } from "../activity/index.ts";
export { AUTOMATION_STUDIO_ACTIVITY_LIMITS } from "../activity/index.ts";
export { automationStudioActivityLoopWords, type AutomationStudioActivityLoopPass } from "./loop/index.ts";
export { observeAutomationStudioEvidenceLoop } from "./observer.ts";
export { automationStudioWhileThinking } from "./thinking-status.ts";
export {
  automationStudioProjectCardWords,
  automationStudioProjectSubflowName,
  automationStudioProjectSubflowPurpose,
  emitAutomationStudioProjectBriefCard,
  emitAutomationStudioProjectPlanCard,
  emitAutomationStudioProjectReceiptCard,
  emitAutomationStudioProjectReturnCard,
  type AutomationStudioProjectBriefCardInput,
  type AutomationStudioProjectPlanCardInput,
  type AutomationStudioProjectReceiptCardInput,
  type AutomationStudioProjectReturnCardInput
} from "./project/index.ts";
export { withAutomationStudioRunActivity } from "./run.ts";
export { automationStudioActivityRunScope } from "./run-scope.ts";
export { runWithAutomationStudioActivity } from "./scope.ts";
export { automationStudioActivityStepAnnounced, automationStudioActivityStepNumbers, emitAutomationStudioActivityStep, emitAutomationStudioActivityStepInterference, emitAutomationStudioActivityStepReacquire, emitAutomationStudioActivityStepRecovering, emitAutomationStudioActivityStepRecovery, emitAutomationStudioActivityStepSkipped } from "./step/index.ts";
export { emitAutomationStudioActivityThought } from "./thought.ts";
export {
  automationStudioActivityAction,
  automationStudioActivityCheckRefusalReasons,
  automationStudioActivityCompletionRefusal,
  automationStudioActivityDecision,
  automationStudioActivityDraftEditCard,
  automationStudioActivityEndedReason,
  automationStudioActivityHumanLabel,
  automationStudioActivityIssuesOf,
  automationStudioActivityIssueWords,
  AUTOMATION_STUDIO_ACTIVITY_NOTHING_LEFT,
  automationStudioActivityLeftTold,
  automationStudioActivityPersonWords,
  automationStudioActivityReasonText,
  automationStudioActivityRecoveryChoice,
  automationStudioActivityTimeLimitTold,
  automationStudioActivityToolCall,
  type AutomationStudioActivityLeftAct,
  type AutomationStudioActivityTimeLimitTried,
  type AutomationStudioRecoveryNext
} from "./wording/index.ts";
