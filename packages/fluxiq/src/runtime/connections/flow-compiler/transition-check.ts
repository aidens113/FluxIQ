import { serializeCanonicalJson, type ViewStateDiff } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  isEnvironmentNodeReference,
  type Environment,
  type EnvironmentActions
} from "@fluxiq/contracts/environment-nodes";
import { automationStudioSecretNamedKey } from "../../loop-limits/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { OfflineFlowVerificationIssue, SymbolicRecordedStep } from "./types.ts";

function jsonEqual(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  if (left === undefined && right === undefined) return true;
  if (left === undefined || right === undefined) return false;
  return serializeCanonicalJson(left) === serializeCanonicalJson(right);
}

/** Checks a compiled step for leaked raw client `ref`, node-reference attributes, or secret keys. */
export function findStepSecretOrRefLeak<A extends EnvironmentActions>(
  environment: Environment<A>,
  step: SymbolicRecordedStep
): string | undefined {
  if (step.targetIdentityRecord !== undefined) {
    for (const attrName of Object.keys(step.targetIdentityRecord.attributes)) {
      if (attrName === "ref") {
        return `Step ${String(step.stepIndex)} targetIdentityRecord leaked raw "ref" attribute.`;
      }
      if (automationStudioSecretNamedKey(attrName)) {
        return `Step ${String(step.stepIndex)} targetIdentityRecord leaked secret-named attribute "${attrName}".`;
      }
      if (isEnvironmentNodeReference(environment.attributes[attrName])) {
        return `Step ${String(step.stepIndex)} targetIdentityRecord leaked node-reference attribute "${attrName}".`;
      }
    }
  }

  if (step.targetDisambiguator?.ancestorIdentityRecords !== undefined) {
    for (let depth = 0; depth < step.targetDisambiguator.ancestorIdentityRecords.length; depth += 1) {
      const record = step.targetDisambiguator.ancestorIdentityRecords[depth];
      if (record === undefined) continue;
      for (const attrName of Object.keys(record.attributes)) {
        if (attrName === "ref") {
          return `Step ${String(step.stepIndex)} targetDisambiguator.ancestorIdentityRecords[${String(depth)}] leaked raw "ref" attribute.`;
        }
        if (automationStudioSecretNamedKey(attrName)) {
          return `Step ${String(step.stepIndex)} targetDisambiguator.ancestorIdentityRecords[${String(depth)}] leaked secret-named attribute "${attrName}".`;
        }
        if (isEnvironmentNodeReference(environment.attributes[attrName])) {
          return `Step ${String(step.stepIndex)} targetDisambiguator.ancestorIdentityRecords[${String(depth)}] leaked node-reference attribute "${attrName}".`;
        }
      }
    }
  }

  for (const paramName of Object.keys(step.paramsWithoutSecrets)) {
    if (paramName === "ref") {
      return `Step ${String(step.stepIndex)} paramsWithoutSecrets leaked raw "ref" parameter.`;
    }
    if (automationStudioSecretNamedKey(paramName)) {
      return `Step ${String(step.stepIndex)} paramsWithoutSecrets leaked secret-named parameter "${paramName}".`;
    }
  }

  return undefined;
}

/** Verifies recorded before/after working-memory views against a step's expected transition outcomes. */
export function checkExpectedStepTransition(
  step: SymbolicRecordedStep,
  beforeWm: WorkingMemoryState,
  afterWm: WorkingMemoryState,
  expectedDiff: ViewStateDiff | undefined,
  stepData: JsonValue | undefined,
  recordingId: string
): readonly OfflineFlowVerificationIssue[] {
  const issues: OfflineFlowVerificationIssue[] = [];
  const exactBeforeMatch = beforeWm.stateSignature === step.beforeViewSignature;

  if (exactBeforeMatch && afterWm.stateSignature !== step.afterViewSignature) {
    issues.push({
      code: "transition_mismatch",
      recordingId,
      stepIndex: step.stepIndex,
      message: `Expected post-step signature "${step.afterViewSignature}" for matching pre-view, observed "${afterWm.stateSignature}".`
    });
  }

  const expectedStateChange = step.beforeViewSignature !== step.afterViewSignature;
  if (expectedStateChange && beforeWm.stateSignature === afterWm.stateSignature) {
    issues.push({
      code: "transition_mismatch",
      recordingId,
      stepIndex: step.stepIndex,
      message: `Step ${String(step.stepIndex)} ("${step.action}") expected a state transition, but before and after views are identical.`
    });
  }

  if (expectedDiff === undefined) {
    return issues;
  }

  for (const expectedContext of expectedDiff.contextChanged) {
    const observedValue = afterWm.context[expectedContext.field];
    if (!jsonEqual(observedValue, expectedContext.nextValue)) {
      issues.push({
        code: "transition_mismatch",
        recordingId,
        stepIndex: step.stepIndex,
        message: `Context field "${expectedContext.field}" did not match expected value after step ${String(step.stepIndex)}.`
      });
    }
  }

  const observedDiff = afterWm.diffFromPrevious;
  for (const expectedAttr of expectedDiff.attrsChanged) {
    const matchedAttrChange = observedDiff?.attrsChanged.some((observed) => {
      if (observed.attribute !== expectedAttr.attribute) return false;
      if (!jsonEqual(observed.nextValue, expectedAttr.nextValue)) return false;
      if (exactBeforeMatch && observed.nodeId !== expectedAttr.nodeId) return false;
      return true;
    });

    if (matchedAttrChange !== true) {
      issues.push({
        code: "transition_mismatch",
        recordingId,
        stepIndex: step.stepIndex,
        message: `Expected attribute change "${expectedAttr.attribute}" was not observed after step ${String(step.stepIndex)}.`
      });
    }
  }

  if (expectedDiff.dataReturned !== undefined && stepData === undefined) {
    issues.push({
      code: "transition_mismatch",
      recordingId,
      stepIndex: step.stepIndex,
      message: `Step ${String(step.stepIndex)} ("${step.action}") expected returned data, but none was recorded.`
    });
  }

  return issues;
}
