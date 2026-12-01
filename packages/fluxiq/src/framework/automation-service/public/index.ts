// The framework's public automation entry, `fluxiq/automation`: what a client of the
// automation runtime imports. Automation Studio is one such client, and its own entry,
// `fluxiq/automation-studio`, holds only the controller: endpoints, view state and
// metadata. Node-only; browser code uses this entry's browser-safe subpaths.
export * from "../../../api-contracts/automation.ts";
export * from "../../../flows/executable/result-data-graph/index.ts";
export * from "../../../engine/automation/data-graph/index.ts";
export type { AutomationStudioSourceCapturedEvent, AutomationStudioSourceCapturedOutputBinding } from "../../../engine/automation/source-capture/index.ts";
export { recordAutomationStudioCreatedProjectOwner } from "../../persistence/automation/ownership/index.ts";
export { runAutomationStudioRecordedTraceSession } from "../service/recorded-trace-session/index.ts";
export type { AutomationStudioRecordedTraceEnvironment, AutomationStudioRecordedTraceGap, AutomationStudioRecordedTraceOutcome, AutomationStudioRecordedTraceSessionInput } from "../service/recorded-trace-session/index.ts";
export { projectAutomationStudioFailureControlRecord } from "@fluxiq/contracts/automation";
export type { AutomationStudioDatasetCaptureBegin, AutomationStudioDatasetCaptureChunk, AutomationStudioDatasetCaptureFailure, AutomationStudioDatasetCaptureFinish, AutomationStudioDatasetCaptureReader, AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureRef, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
export * from "../actionability/index.ts";
export type { AutomationStudioChangeFeedOperation } from "../../../api-contracts/automation.ts";
export * from "../../../runtime/recording/client-gateway/index.ts";
export * from "../../../flows/authoring/dsl/index.ts";
export * from "../../../runtime/target-matching/fingerprinting/index.ts";
export * from "../../../runtime/environment-nodes/index.ts";
export { registerEnvironment, EnvironmentRegistrationError } from "../../environments/index.ts";
export { defineEnvironment, environmentNodeId, EnvironmentDefinitionError } from "@fluxiq/contracts/environment-nodes";
export type { Environment, EnvironmentAction, EnvironmentActionCall, EnvironmentActionReply, EnvironmentActionResult, EnvironmentActions, EnvironmentDefinition, EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentNodeAttributeValue, EnvironmentNodeAttributes, EnvironmentNodeCompare, EnvironmentNodeIdentity, EnvironmentRecordingEvent, EnvironmentRecordingMapper, EnvironmentScope, EnvironmentView, EnvironmentWords } from "@fluxiq/contracts/environment-nodes";
export * from "../learning/index.ts";
export * from "../mining/index.ts";
export * from "../../../flows/authoring/model/index.ts";
export * from "../nodes/index.ts";
export * from "../../../runtime/recording/normalization/index.ts";
export * from "../index.ts";
export * from "../../persistence/automation/index.ts";
export * from "../testing/index.ts";
export * from "../../../api-contracts/automation/document-types/index.ts";
