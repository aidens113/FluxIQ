// Barrel for the automation-studio LLM runtime. The export list mirrors what
// runtime/index.ts published for these modules before they moved here, so the
// program's public surface is unchanged. token-estimation.ts stays internal
// for the same reason: runtime/index.ts never exported it.
export * from "./harness/index.ts";
export * from "./action-continuation/index.ts";
export type * from "./act-admission/index.ts";
export * from "./provider-contract.ts";
// What an untyped provider throw was, as read and as a stored Flow Bootstrap
// failure carries it once the harness has screened it (`throw-account/`).
export * from "./throw-account/index.ts";
export * from "./provider-factories.ts";
// The retry policy every provider call runs under, and the record of what it did
// (`provider-retry/`). Public because the record travels out of a run: a caller
// reading a failed build has to be able to name the type it is holding, and a
// host accounting for a run's wall clock has to be able to say how much of it
// went on waiting for a provider that was rate limiting us.
export * from "./provider-retry/index.ts";
// What a provider said when it refused a request, typed by the runtime-owned
// provider-refusal seam shared with Flow Bootstrap diagnostics.
// Public because the stored failure a build writes is meant to carry it: a
// reader outside runtime/llm has to be able to name the type it is holding.
export * from "./provider-refusal/index.ts";
export { estimateAutomationStudioDeepSeekInputTokens } from "./deepseek/index.ts";
// Which models Core will send to (`deepseek/models.ts`). The set and its
// default are public because every layer between Flow settings and the provider
// has to agree on them, and because one hardcoded string in each of those
// layers is what made DeepSeek's last rename a source edit in two repositories
// at once.
// The default is the developer and Lab knob `FLUXIQ_LLM_DEFAULT_MODEL`, read
// once at load, `deepseek-flash` when unset.
export {
  AUTOMATION_STUDIO_DEEPSEEK_BUILT_IN_DEFAULT_MODEL,
  AUTOMATION_STUDIO_DEEPSEEK_DEFAULT_MODEL,
  AUTOMATION_STUDIO_DEEPSEEK_MODEL_LIMITS,
  AUTOMATION_STUDIO_DEEPSEEK_MODELS,
  AUTOMATION_STUDIO_LLM_DEFAULT_MODEL_ENV,
  automationStudioDeepSeekModelRefusal,
  isAutomationStudioDeepSeekModel,
  resolveAutomationStudioDeepSeekModel,
  resolveAutomationStudioLlmDefaultModel,
  type AutomationStudioDeepSeekModel
} from "./deepseek/index.ts";
// What a call costs, beside the adapter that makes it: dated provider prices,
// and the cache split a reply reports (`deepseek/pricing.ts`).
export {
  AUTOMATION_STUDIO_DEEPSEEK_OFF_PEAK_RATE_MULTIPLIER,
  AUTOMATION_STUDIO_DEEPSEEK_PEAK_CACHE_HIT_INPUT_USD_PER_MILLION_TOKENS,
  AUTOMATION_STUDIO_DEEPSEEK_PEAK_CACHE_MISS_INPUT_USD_PER_MILLION_TOKENS,
  AUTOMATION_STUDIO_DEEPSEEK_PEAK_OUTPUT_USD_PER_MILLION_TOKENS,
  estimateAutomationStudioDeepSeekCostUsd
} from "./deepseek/index.ts";
// The chat window's model call and the key it is released
// (`deepseek/panel-command.ts`, `deepseek/panel-command-key.ts`). Public
// because the host binds them: the key comes from Secret Keys, which only the
// host holds.
export {
  automationStudioPanelCommandKeyFromSecretKeys,
  createAutomationStudioDeepSeekPanelCommandModel,
  type AutomationStudioDeepSeekPanelCommandOptions,
  type AutomationStudioPanelCommandKeyPorts
} from "./deepseek/index.ts";
export { releaseAutomationStudioSessionDeepSeekKey, type AutomationStudioSessionKeyOptions, type AutomationStudioSessionKeyPorts } from "./deepseek/index.ts";
export * from "./failure-disposition.ts";
export * from "./evidence-loop.ts";
export { automationStudioLlmEvidenceParseToolExecutionResult } from "./evidence-loop-decision.ts";
// What a reply that could not be read is said as, and what the build's ending is told of them (`unreadable-reply.ts`).
// No count of them ends a loop (t1056).
export {
  automationStudioLlmUnreadableReplySaid,
  type AutomationStudioLlmEvidenceLoopUnreadable
} from "../models/failures/index.ts";
// A provider that stopped answering: what ends a loop on it, and what the
// build's ending is told (`unanswered-calls.ts`).
export {
  automationStudioLlmProviderUnanswered,
  type AutomationStudioLlmEvidenceLoopProviderUnavailable
} from "../models/failures/index.ts";
// The decision history: every decision a loop made and what it answered, the
// entry that shows it beside the window, and what one decision is shown
// (`decision-context/`). Public because a caller reading a run's evidence has
// to be able to name the entry and read its rows.
export * from "./decision-context/index.ts";
// Core's tool that gives back a held view a newer result replaced (`evidence-recall/`, t194 w48).
export * from "./evidence-recall/index.ts";
// The page channel (page-diff D1-D7): the keyed-line page view a domain hands Core,
// its declaration, the projection that shows each page whole once and as changes
// after, and `core.full_page` (`view-channel/`).
export * from "./view-channel/index.ts";
// What the model is told when the draft refuses one of its amendments, and the
// entry it arrives under. Published beside the loop for the same reason the
// decision and completion feedback are: a caller reading a run's evidence has
// to be able to name the entry.
export {
  AUTOMATION_STUDIO_LLM_EVIDENCE_AMENDMENT_FEEDBACK_TOOL_ID,
  automationStudioLlmEvidenceDraftAmendmentFeedback
} from "./draft-amendment-feedback/index.ts";
export * from "./harness-options/index.ts";
// A bound domain's own system instructions (`domain-instructions/`): public
// because a downstream domain types the `systemInstructions` it binds with
// them, and checks its text against the same bound Core enforces at bind time.
export * from "./domain-instructions/index.ts";
// What a bound domain lets a model read of every request made for its work (`model-projection/`).
export * from "./model-projection/index.ts";
// The run an evidence loop belongs to, and what a domain releases when it ends (`run-end/`).
export * from "./run-end/index.ts";
// A run's model per role, routed through one provider (`role-routing/`).
export * from "./role-routing/index.ts";
// The library as one thing a build may do: the verb that runs a node of the
// registry against the live target, and how such a step is written down.
export * from "./node-tools/index.ts";
export * from "./stages/index.ts";
export * from "./run-budget.ts";
export type { AutomationStudioLlmBuildPurseCharged } from "./build-purse/index.ts";
export { automationStudioLlmBuildCallRecord } from "./run-call-record.ts";
export type {
  AutomationStudioLlmBuildCall,
  AutomationStudioLlmRunCallCharge,
  AutomationStudioLlmRunCallChargeBasis,
  AutomationStudioLlmRunCallDescription,
  AutomationStudioLlmRunCallOutcome,
  AutomationStudioLlmRunCallRecord
} from "./run-call-record.ts";
export * from "./model-caller.ts";
// The host's provider for calls made on a person's behalf: their own key,
// released per call to their authenticated principal (`session-key-provider.ts`).
export * from "./session-key-provider.ts";
// Core's model setup for one model on one key, which any host that holds a key itself binds (`keyed-provider-resolution.ts`).
export * from "./keyed-provider-resolution.ts";
export * from "./resolver-contract.ts";
// The bounds one evidence-guided build's loop runs under: the resolution's tokens and the run's
// purse (`flow-execution-limits/`). Numbers only: the purse enforces them.
export * from "./flow-execution-limits/index.ts";
// Every model exchange and tool call of a run written as its own folder when
// `FLUXIQ_LLM_STEP_LOG_DIR` names an absolute directory (`step-log/`). Public
// because the service's test of a stopped build's Flow wraps its tool calls
// with it, and the build's phases set the round and phase of each step.
export * from "./step-log/index.ts";
// The build trace's lines for a build's steps outside its loop -- its judges,
// the build call and the apply (`evidence-progress/build-trace.ts`, t174-w116).
export { automationStudioLlmBuildTrace } from "./evidence-progress/index.ts";

export * from "./models/index.ts";
export { createAutomationStudioAnthropicPanelCommandModel, estimateAutomationStudioAnthropicCostUsd, type AutomationStudioAnthropicPanelCommandOptions } from "./anthropic/index.ts";
export { releaseAutomationStudioSessionProviderKey, automationStudioSessionKeyProvider } from "../models/secrets/index.ts";
