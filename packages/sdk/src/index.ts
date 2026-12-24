// `@fluxiq/sdk`: a thin TypeScript client of the FluxNode HTTP API, for Node.
//
//   const fluxiq = await FluxIQ.connect();
//   const run = await fluxiq.run(node, inputs);
//
// The contracts (`@fluxiq/contracts/fluxnode`, `@fluxiq/contracts/connection`) are the one
// source of every wire shape; this package adds the zod bridge, the credential chain and
// key signing, and the event loop that answers the engine's check in this process.
// `@fluxiq/sdk/client` is the same client without the Node conveniences, for browsers.
export { z } from "zod";
export * from "./client/index.ts";
export * from "./connection/index.ts";
export * from "./define/index.ts";
export * from "./errors/index.ts";
export * from "./keys/index.ts";
export * from "./knowledge/index.ts";
export * from "./node/index.ts";
export * from "./pipeline/index.ts";
export * from "./schema/index.ts";
export * from "./session/index.ts";
// The Node `FluxIQ` (credential chain, signing keys) is this entry's `FluxIQ`.
export { FluxIQ } from "./node/index.ts";
export { FLUXNODE_CORE_TOOL_POLICIES, FLUXNODE_PROMPT_SECTIONS } from "@fluxiq/contracts/fluxnode";
export type { FluxNodeOptions, FluxNodeOverrides, FluxNodePromptSectionId, FluxNodeTextOverride } from "@fluxiq/contracts/fluxnode";
export { defineEnvironment, environmentNodeId } from "@fluxiq/contracts/environment-nodes";
export type {
  Environment,
  EnvironmentAction,
  EnvironmentActionCall,
  EnvironmentActionReply,
  EnvironmentActionResult,
  EnvironmentActions,
  EnvironmentDefinition,
  EnvironmentNode,
  EnvironmentNodeAttributeDeclaration,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue,
  EnvironmentNodeAttributes,
  EnvironmentNodeBounds,
  EnvironmentNodeCompare,
  EnvironmentNodeIdentity,
  EnvironmentNodeModelFormat,
  EnvironmentRecordingEvent,
  EnvironmentRecordingMapper,
  EnvironmentScope,
  EnvironmentTrace,
  EnvironmentView,
  EnvironmentWords
} from "@fluxiq/contracts/environment-nodes";
export { computeKnowledgePackDigest, knowledgePackSchema } from "@fluxiq/contracts/connections";
export type {
  ConceptLexiconEntry,
  ConnectionRule,
  EvidenceGrade,
  FactAtom,
  FactRule,
  FactTerm,
  GoalSpec,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack,
  MethodRule,
  RuleProvenance,
  TransitionRule,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
