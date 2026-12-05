// Barrel for the harness-option registry: the actions the exploration loop may
// take to gather information, who may add to them, and Core's own neutral set.
export {
  AUTOMATION_STUDIO_HARNESS_OPTION_LIMIT,
  automationStudioHarnessOptionIssues,
  automationStudioHarnessOptionTool,
  type AutomationStudioHarnessOption,
  type AutomationStudioHarnessOptionBundle,
  type AutomationStudioHarnessOptionExecution,
  type AutomationStudioHarnessOptionImplementation,
  type AutomationStudioHarnessOptionSafety,
  type AutomationStudioHarnessOptionSideEffect,
  type AutomationStudioHarnessOptionStage
} from "./option.ts";
export type { AutomationStudioHarnessOptionHost, AutomationStudioHarnessOptionHostContext } from "./host.ts";
export { automationStudioJudgeEvidenceCapability, type AutomationStudioJudgeEvidenceProjector } from "./judge-evidence.ts";
export {
  AUTOMATION_STUDIO_BUILTIN_HARNESS_OPTION_IDS,
  builtinAutomationStudioHarnessOptions
} from "./builtin.ts";
export {
  AutomationStudioHarnessOptionRegistry,
  type AutomationStudioHarnessOptionLoopBinding,
  type AutomationStudioHarnessOptionResolution
} from "./registry.ts";
// Which build a domain's evidence call belongs to, said by Core so the domain
// never parses Core's call ids (t728), and the build frame a build runs in.
export {
  automationStudioEvidenceBuildScope,
  runWithAutomationStudioEvidenceBuildScope,
  type AutomationStudioEvidenceBuildScope
} from "./evidence-build-scope.ts";
// A move Core makes itself, framed `move: "core"` so a domain holds it to none of the model's rules (t743).
export { automationStudioCoreMoveRunning, runAsAutomationStudioCoreMove } from "./core-move.ts";
// A look Core takes itself and shows the model, framed `look: "shown"` (t1147).
export { automationStudioShownCoreLookRunning, runAsAutomationStudioShownCoreLook } from "./shown-core-look.ts";
export { automationStudioEvidenceBuildBound, automationStudioEvidenceBuildId, runWithAutomationStudioEvidenceBuild } from "./evidence-build.ts";
export {
  automationStudioHarnessInputWithDeniedEvidenceKeys,
  automationStudioHarnessOptionBundleFromBinding,
  automationStudioHarnessOptionRegistry,
  type AutomationStudioLlmEvidenceRuntimeBinding,
  type AutomationStudioPlanControlState,
  type AutomationStudioPlanHandleReach,
  type AutomationStudioPlanHandleView
} from "./binding.ts";
// A generated plan node that names an opaque handle, and the domain's
// resolution of every node's parameters into the ones it runs with.
export {
  AUTOMATION_STUDIO_PLAN_NODE_HANDLE_KEY,
  AUTOMATION_STUDIO_PLAN_NODE_HANDLE_LOCATION_KEY,
  automationStudioPlanNodeHandleSites,
  automationStudioPlanNodeParametersNameHandle,
  type AutomationStudioPlanNodeHandleSite
} from "./plan/index.ts";
// What a step says its own action would lastingly do, which is the only thing
// the permission gate cannot work out for itself.
export {
  AUTOMATION_STUDIO_PLAN_STEP_CONSEQUENCES_KEY,
  automationStudioPlanStepConsequences,
  type AutomationStudioPlanStepConsequences
} from "./plan/index.ts";
// The page facts a plan states whose targets name a handle, which resolution reaches too.
export {
  AUTOMATION_STUDIO_PLAN_FACT_TARGET_DEFINITION_ID,
  automationStudioPlanFactTargetSites,
  automationStudioPlanMetadataFactHandlePaths,
  type AutomationStudioPlanFactTargetSite
} from "./plan/index.ts";
export {
  AUTOMATION_STUDIO_PLAN_PARAMETER_ISSUE_CODES,
  assertAutomationStudioFlowBootstrapPlanHandlesResolved,
  resolveAutomationStudioFlowBootstrapPlanParameters,
  type AutomationStudioFlowBootstrapPlanHandleView,
  type AutomationStudioFlowBootstrapPlanParameterResolution
} from "./plan/index.ts";
export {
  checkAutomationStudioFlowBootstrapCompletion,
  checkAutomationStudioFlowBootstrapPlanCompletion,
  type AutomationStudioFlowBootstrapCompletionFailureCode,
  type AutomationStudioFlowBootstrapCompletionInput,
  type AutomationStudioFlowBootstrapCompletionVerdict,
  type AutomationStudioFlowBootstrapComposedCompletionInput
} from "./bootstrap-completion.ts";
export { automationStudioRepeatSuggestion, type AutomationStudioRepeatSuggestion } from "./repeat-suggestion.ts";
// The instruction's acts as the checklist a Flow Bootstrap's loop shows beside its draft.
export { automationStudioFlowBootstrapDraftActs } from "./draft-acts.ts";

