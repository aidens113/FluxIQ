// What a patch to a Flow's graph is applied through: the contract a domain's
// target check answers in (still part of the evidence binding a domain
// implements), the insert a repair makes when the failure is a step the Flow
// never had, and the one overlay every patch kind is applied through, with the
// unit digest guard that holds a repair to the unit it names (state-aware
// recovery plan, C6 step 8 and C12). The run's own live patch went with
// `runRuntimeSession` (t1114 B8b).

export * from "./refusal-reasons.ts";
export * from "./step-insert.ts";
export * from "./overlay.ts";
export { automationStudioGraphUnitDigests, automationStudioGraphUnits, automationStudioRepairUnitDigest, automationStudioUnitDigestRefusal, type AutomationStudioGraphUnitKey, type AutomationStudioGraphUnits, type AutomationStudioUnitGraph } from "./unit-digest.ts";
export type { AutomationStudioOverlayValidationContext } from "./overlay-validation.ts";
