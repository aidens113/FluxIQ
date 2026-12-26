import { createHash } from "node:crypto";
import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  environmentActionNodeParams,
  environmentViewWithoutSecrets,
  isEnvironmentNodeReference,
  type Environment,
  type EnvironmentActions,
  type EnvironmentNode,
  type EnvironmentNodeAttributeMap
} from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioFlowDefinition } from "../../../flows/authoring/dsl/index.ts";
import type {
  AutomationStudioFlowEdge,
  AutomationStudioFlowNode
} from "../../../flows/authoring/model/index.ts";
import {
  environmentNodeIdentityRecord,
  environmentNodeRules,
  type EnvironmentNodeIdentityRecord
} from "../../environment-nodes/index.ts";
import { automationStudioSecretNamedKey } from "../../loop-limits/index.ts";
import { computeStepTargetDisambiguator } from "./target-resolve.ts";
import type {
  CompileSymbolicTraceInput,
  CompiledSymbolicFlow,
  StepTargetDisambiguator,
  SymbolicRecordedStep
} from "./types.ts";

const SYMBOLIC_ACTION_NODE_DEFINITION_ID = "connections.symbolic_action";
const SYMBOLIC_ACTION_NODE_VERSION = "1.0.0";
const DEFAULT_TARGET_PARAM_NAME = "target";

function sanitizeIdentityRecord<A extends EnvironmentActions>(
  environment: Environment<A>,
  record: EnvironmentNodeIdentityRecord,
  explicitSecretNames: ReadonlySet<string>
): EnvironmentNodeIdentityRecord {
  const sanitizedAttributes: EnvironmentNodeAttributeMap = {};
  for (const [attrName, attrValue] of Object.entries(record.attributes)) {
    if (attrName === "ref") continue;
    if (explicitSecretNames.has(attrName) || automationStudioSecretNamedKey(attrName)) continue;
    const attrDef = Object.hasOwn(environment.attributes, attrName)
      ? environment.attributes[attrName]
      : undefined;
    if (isEnvironmentNodeReference(attrDef)) continue;
    if (attrValue === undefined || attrValue === null) continue;
    sanitizedAttributes[attrName] = structuredClone(attrValue);
  }
  return { attributes: sanitizedAttributes };
}

function sanitizeJsonValue(
  value: JsonValue,
  explicitSecretNames: ReadonlySet<string>
): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item, explicitSecretNames));
  }
  if (typeof value === "object" && value !== null) {
    const cleaned: Record<string, JsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === "ref") continue;
      if (explicitSecretNames.has(key) || automationStudioSecretNamedKey(key)) continue;
      cleaned[key] = sanitizeJsonValue(entry, explicitSecretNames);
    }
    return cleaned;
  }
  return value;
}

function sanitizeParamsWithoutSecrets(
  params: Readonly<Record<string, JsonValue>>,
  targetParamName: string,
  explicitSecretNames: ReadonlySet<string>
): Record<string, JsonValue> {
  const sanitized: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(params)) {
    if (key === "ref" || key === targetParamName) continue;
    if (explicitSecretNames.has(key) || automationStudioSecretNamedKey(key)) continue;
    sanitized[key] = sanitizeJsonValue(value, explicitSecretNames);
  }
  return sanitized;
}

/**
 * Extracts a neutral `EnvironmentNodeIdentityRecord` from an `EnvironmentNode`,
 * stripping client `ref`, node-reference attributes, and secret attributes.
 */
export function createSymbolicStepIdentityRecord<A extends EnvironmentActions>(
  environment: Environment<A>,
  node: EnvironmentNode
): EnvironmentNodeIdentityRecord {
  return environmentNodeIdentityRecord(environmentNodeRules(environment), node);
}

function sanitizeDisambiguator<A extends EnvironmentActions>(
  environment: Environment<A>,
  disambiguator: StepTargetDisambiguator,
  explicitSecretNames: ReadonlySet<string>
): StepTargetDisambiguator | undefined {
  const sanitizedAncestors =
    disambiguator.ancestorIdentityRecords !== undefined &&
    disambiguator.ancestorIdentityRecords.length > 0
      ? disambiguator.ancestorIdentityRecords.map((entry) =>
          sanitizeIdentityRecord(environment, entry, explicitSecretNames)
        )
      : undefined;
  if (
    sanitizedAncestors === undefined &&
    disambiguator.occurrenceIndex === undefined
  ) {
    return undefined;
  }
  return {
    ...(sanitizedAncestors !== undefined ? { ancestorIdentityRecords: sanitizedAncestors } : {}),
    ...(disambiguator.occurrenceIndex !== undefined
      ? { occurrenceIndex: disambiguator.occurrenceIndex }
      : {}),
    ...(disambiguator.expectedMatchCount !== undefined
      ? { expectedMatchCount: disambiguator.expectedMatchCount }
      : {})
  };
}

/**
 * Compiles verified symbolic execution steps into a deterministic, declarative
 * `AutomationStudioFlowDefinition` paired with sanitized steps and a SHA-256 digest.
 *
 * Guarantees:
 * - Never stores raw client `ref` values or secret parameters in steps or graph nodes.
 * - Preserves declared safety classes and refuses downgrading a lasting environment action.
 * - Produces a sequential node/edge graph with canonical SHA-256 digest.
 */
export function compileSymbolicTraceToFlow<A extends EnvironmentActions>(
  input: CompileSymbolicTraceInput<A>
): CompiledSymbolicFlow {
  const flowId = input.flowId.trim();
  const name = input.name.trim();
  if (flowId.length === 0) {
    throw new Error("flow_compiler.empty_flow_id");
  }
  if (name.length === 0) {
    throw new Error("flow_compiler.empty_flow_name");
  }

  const explicitSecretNames = new Set<string>(input.secretParamNames ?? []);
  const rules = environmentNodeRules(input.environment);
  const sanitizedSteps: SymbolicRecordedStep[] = [];
  const nodes: AutomationStudioFlowNode[] = [];
  const edges: AutomationStudioFlowEdge[] = [];

  for (let index = 0; index < input.steps.length; index += 1) {
    const rawStep = input.steps[index];
    if (rawStep === undefined) continue;

    const actionDef = Object.hasOwn(input.environment.actions, rawStep.action)
      ? input.environment.actions[rawStep.action]
      : undefined;
    if (actionDef === undefined) {
      throw new Error(`flow_compiler.undeclared_action:${rawStep.action}`);
    }

    if (actionDef.lasting !== undefined && rawStep.safety !== "lasting") {
      throw new Error(`flow_compiler.safety_downgrade_refused:${rawStep.action}`);
    }

    const targetParamName =
      rawStep.targetParamName ??
      environmentActionNodeParams(actionDef)[0] ??
      DEFAULT_TARGET_PARAM_NAME;
    const sanitizedTarget =
      rawStep.targetIdentityRecord !== undefined
        ? sanitizeIdentityRecord(
            input.environment,
            rawStep.targetIdentityRecord,
            explicitSecretNames
          )
        : undefined;
    const rawBeforeView = input.beforeViews?.[index];
    const computedDisambiguator =
      rawStep.targetDisambiguator !== undefined
        ? rawStep.targetDisambiguator
        : sanitizedTarget !== undefined && rawBeforeView !== undefined
          ? computeStepTargetDisambiguator({
              environment: input.environment,
              rules,
              beforeView: environmentViewWithoutSecrets(rawBeforeView),
              targetIdentityRecord: sanitizedTarget,
              targetNodeId: rawStep.expectedDiff?.targetNodeId,
              stepIndex: index,
              explicitSecretNames
            })
          : undefined;
    const sanitizedDisambiguator =
      computedDisambiguator !== undefined
        ? sanitizeDisambiguator(input.environment, computedDisambiguator, explicitSecretNames)
        : undefined;

    const sanitizedParams = sanitizeParamsWithoutSecrets(
      rawStep.paramsWithoutSecrets,
      targetParamName,
      explicitSecretNames
    );

    const expectedDiff =
      rawStep.expectedDiff !== undefined ? structuredClone(rawStep.expectedDiff) : undefined;

    const cleanStep: SymbolicRecordedStep = {
      stepIndex: index,
      action: rawStep.action,
      ...(sanitizedTarget !== undefined ? { targetIdentityRecord: sanitizedTarget } : {}),
      ...(sanitizedDisambiguator !== undefined ? { targetDisambiguator: sanitizedDisambiguator } : {}),
      ...(sanitizedTarget !== undefined ? { targetParamName } : {}),
      paramsWithoutSecrets: sanitizedParams,
      safety: rawStep.safety,
      ...(expectedDiff !== undefined ? { expectedDiff } : {}),
      beforeViewSignature: rawStep.beforeViewSignature,
      afterViewSignature: rawStep.afterViewSignature,
      ...(rawStep.label !== undefined ? { label: rawStep.label } : {})
    };
    sanitizedSteps.push(cleanStep);

    const nodeId = `step_${String(index)}`;
    const parameterValues: JsonObject = {
      action: cleanStep.action,
      safety: cleanStep.safety,
      params: sanitizedParams,
      ...(sanitizedTarget !== undefined
        ? {
            targetParamName,
            targetIdentity: sanitizedTarget.attributes as JsonObject,
            ...(sanitizedDisambiguator !== undefined
              ? { targetDisambiguator: sanitizedDisambiguator as unknown as JsonObject }
              : {})
          }
        : {})
    };

    const metadata: JsonObject = {
      stepIndex: index,
      environmentId: input.environment.id,
      beforeViewSignature: cleanStep.beforeViewSignature,
      afterViewSignature: cleanStep.afterViewSignature,
      ...(expectedDiff !== undefined ? { expectedDiff: expectedDiff as unknown as JsonObject } : {})
    };

    nodes.push({
      id: nodeId,
      definitionId: SYMBOLIC_ACTION_NODE_DEFINITION_ID,
      definitionVersion: SYMBOLIC_ACTION_NODE_VERSION,
      label: cleanStep.label ?? `Step ${String(index + 1)}: ${cleanStep.action}`,
      parameterValues,
      metadata
    });

    if (index > 0) {
      edges.push({
        id: `edge_${String(index - 1)}_${String(index)}`,
        sourceNodeId: `step_${String(index - 1)}`,
        targetNodeId: nodeId,
        sourcePortId: "next",
        targetPortId: "in"
      });
    }
  }

  const uniqueInputNames =
    input.inputNames !== undefined ? [...new Set(input.inputNames)].filter((n) => n.length > 0) : [];

  const definition: AutomationStudioFlowDefinition = {
    flowId,
    name,
    ...(input.description !== undefined ? { description: input.description } : {}),
    origin: "recorded",
    metadata: {
      flowRepresentationVersion: 1,
      flowRepresentationKind: "orchestration"
    },
    ...(uniqueInputNames.length > 0
      ? {
          interface: {
            inputs: uniqueInputNames.map((inputName) => ({
              id: inputName,
              name: inputName,
              valueType: { kind: "unknown" as const }
            })),
            outputs: []
          }
        }
      : {}),
    nodes,
    edges
  };

  const canonicalPayload = serializeCanonicalJson({
    flowId,
    name,
    environmentId: input.environment.id,
    steps: sanitizedSteps,
    definition
  });
  const digest = createHash("sha256").update(canonicalPayload, "utf8").digest("hex");

  return {
    flowId,
    name,
    environmentId: input.environment.id,
    steps: sanitizedSteps,
    definition,
    digest
  };
}
