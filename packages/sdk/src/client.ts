// `@fluxiq/sdk/client`: the browser-safe client of the FluxNode HTTP API.
//
//   const fluxiq = await FluxIQ.connect({ url: "https://getfluxiq.com", credential: { type: "panel-session" } });
//   const run = await fluxiq.run(node, inputs);
//
// It reaches every kind of FluxIQ server through one `FluxIQServerConnection` and imports
// nothing from `process`, `fs`, `os` or any `node:` module. The Node conveniences
// (`FLUXIQ_KEY`, key files, profiles, `~/.fluxiq`, signing keys) are `@fluxiq/sdk`'s.
export { z } from "zod";
export * from "./client/index.ts";
export * from "./connection/index.ts";
export * from "./define/index.ts";
export * from "./errors/index.ts";
export * from "./knowledge/index.ts";
export * from "./pipeline/index.ts";
export * from "./schema/index.ts";
export * from "./session/index.ts";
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
