import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { ActionSafetyLevel } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { isAttributeExposedToReasoner } from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentActionCall,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import type { SymbolicFluxNodeTraceRecording } from "../adapter/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { buildActionKey, resolveEffectiveSafety } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot } from "../working-memory/index.ts";
import type { FindActionInRecordingsInput, RecordingLookupMatch } from "./types.ts";

function toAttributeValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") return undefined;
      record[key] = entry;
    }
    return record;
  }
  return undefined;
}

function toAttributeMap(
  attributes: Readonly<Record<string, JsonValue>>
): EnvironmentNodeAttributeMap {
  const result: EnvironmentNodeAttributeMap = {};
  for (const [key, value] of Object.entries(attributes)) {
    const converted = toAttributeValue(value);
    if (converted !== undefined) {
      result[key] = converted;
    }
  }
  return result;
}

function didRecordingAdvanceCleanly(recording: SymbolicFluxNodeTraceRecording): boolean {
  if (!recording.dispatchResult.ok) return false;
  if (recording.dispatchResult.error !== undefined) return false;
  if (recording.afterStateSignature !== recording.beforeStateSignature) return true;
  if (recording.dispatchResult.data !== undefined) return true;
  const diff = recording.diff;
  return (
    diff.nodesAdded.length > 0 ||
    diff.nodesRemoved.length > 0 ||
    diff.attrsChanged.length > 0 ||
    diff.contextChanged.length > 0 ||
    diff.dataReturned !== undefined
  );
}

function sanitizeRecordedParams(
  params: Readonly<Record<string, JsonValue>>,
  targetNodeId: string | undefined
): Readonly<Record<string, JsonValue>> {
  const copy: Record<string, JsonValue> = {};
  const keys = Object.keys(params).sort(compareCodeUnits);
  for (const key of keys) {
    if (targetNodeId !== undefined && key === "target") {
      continue;
    }
    const value = params[key];
    if (value !== undefined) {
      copy[key] = value;
    }
  }
  return Object.freeze(copy);
}

function resolveSafetyForLookup(
  recordingSafety: ActionSafetyLevel,
  actionName: string,
  targetNode: WorkingMemoryNodeSnapshot | undefined,
  params: Readonly<Record<string, JsonValue>>,
  environment: Environment | undefined,
  knowledgeBase: FindActionInRecordingsInput["knowledgeBase"]
): ActionSafetyLevel {
  const baseSafety = resolveEffectiveSafety(recordingSafety, actionName, environment, knowledgeBase);
  if (baseSafety === "lasting") {
    return "lasting";
  }
  if (environment?.lastingAct !== undefined) {
    const call: EnvironmentActionCall = {
      action: actionName,
      params: { ...params },
      nodes: targetNode !== undefined ? { target: toAttributeMap(targetNode.attributes) } : {}
    };
    if (environment.lastingAct(call) !== undefined) {
      return "lasting";
    }
  }
  return baseSafety;
}

function isActionAllowedInEnvironment(
  actionName: string,
  environment: Environment | undefined
): boolean {
  if (environment === undefined) return true;
  return Object.hasOwn(environment.actions, actionName);
}

function isSameFailedAttempt(
  input: FindActionInRecordingsInput,
  actionName: string,
  targetNodeId: string | undefined
): boolean {
  const attempted = input.gap.actionAttempted;
  if (attempted === undefined) return false;
  if (attempted.action !== actionName) return false;
  if (attempted.target === undefined && targetNodeId === undefined) return true;
  if (attempted.target?.kind === "nodeId" && attempted.target.nodeId === targetNodeId) {
    return true;
  }
  return false;
}

type AttributeMatchScore = {
  readonly exactAllKeys: boolean;
  readonly matchedCount: number;
};

function scoreExposedNodeAttributes(
  recordedAttributes: Readonly<Record<string, JsonValue>>,
  liveNode: WorkingMemoryNodeSnapshot,
  environment: Environment | undefined
): AttributeMatchScore | undefined {
  const recordedKeys = Object.keys(recordedAttributes).filter((key) => {
    if (liveNode.secretAttributeNames.includes(key)) return false;
    if (environment !== undefined) {
      const decl = environment.attributes[key];
      if (decl === undefined || !isAttributeExposedToReasoner(decl)) {
        return false;
      }
    }
    return true;
  });

  if (recordedKeys.length === 0) {
    return undefined;
  }

  let matchedCount = 0;
  let nonStateTotal = 0;
  let nonStateMatched = 0;

  for (const key of recordedKeys) {
    const recordedValue = recordedAttributes[key];
    const liveValue = liveNode.attributes[key];
    const isStateAttr = environment?.attributes[key]?.state === true;

    if (!isStateAttr) {
      nonStateTotal += 1;
    }

    const equals =
      recordedValue !== undefined &&
      liveValue !== undefined &&
      serializeCanonicalJson(recordedValue) === serializeCanonicalJson(liveValue);

    if (equals) {
      matchedCount += 1;
      if (!isStateAttr) {
        nonStateMatched += 1;
      }
    } else if (key === "role" || key === "label") {
      return undefined;
    }
  }

  if (matchedCount === 0) {
    return undefined;
  }

  const exactAllKeys = matchedCount === recordedKeys.length;
  if (exactAllKeys) {
    return { exactAllKeys: true, matchedCount };
  }

  if (nonStateTotal > 0 && nonStateMatched === nonStateTotal) {
    return { exactAllKeys: false, matchedCount };
  }

  return undefined;
}

type RankedLookupCandidate = {
  readonly match: RecordingLookupMatch;
  readonly tier: number;
  readonly exactAllKeys: boolean;
  readonly recordedAtMs: number;
};

/**
 * Searches past `SymbolicFluxNodeTraceRecording[]` first (zero live cost, zero model calls)
 * for a matching state signature or exposed node attributes whose recorded action advanced
 * cleanly without error.
 */
export function findActionInRecordings(
  input: FindActionInRecordingsInput
): RecordingLookupMatch | undefined {
  const { workingMemory, recordings, environment, knowledgeBase } = input;
  if (recordings.length === 0) {
    return undefined;
  }

  const candidates: RankedLookupCandidate[] = [];

  for (const recording of recordings) {
    if (!didRecordingAdvanceCleanly(recording)) continue;
    const actionName = recording.action.action;
    if (!isActionAllowedInEnvironment(actionName, environment)) continue;

    // Tier 1: exact beforeStateSignature match.
    if (recording.beforeStateSignature === workingMemory.stateSignature) {
      const targetNodeId = recording.action.targetNodeId;
      let targetNode: WorkingMemoryNodeSnapshot | undefined;
      if (targetNodeId !== undefined) {
        targetNode = workingMemory.nodes.get(targetNodeId);
        if (targetNode === undefined) continue;
        if (targetNode.attributes.disabled === true) continue;
        if (!targetNode.actions.includes(actionName)) continue;
      }
      if (isSameFailedAttempt(input, actionName, targetNodeId)) continue;

      const params = sanitizeRecordedParams(recording.action.params, targetNodeId);
      const safety = resolveSafetyForLookup(
        recording.action.safety,
        actionName,
        targetNode,
        params,
        environment,
        knowledgeBase
      );
      const actionKey = buildActionKey(actionName, targetNodeId, params);

      candidates.push({
        tier: 0,
        exactAllKeys: true,
        recordedAtMs: recording.recordedAtMs,
        match: {
          action: actionName,
          ...(targetNodeId !== undefined ? { targetNodeId } : {}),
          params,
          safety,
          actionKey,
          recordingStepIndex: recording.stepIndex,
          matchKind: "state_signature",
          matchedAttributeCount:
            recording.action.targetNodeAttributes !== undefined
              ? Object.keys(recording.action.targetNodeAttributes).length
              : 0,
          rationale: `Recovered action "${actionName}" from prior offline recording step ${String(recording.stepIndex)} matching state signature "${workingMemory.stateSignature}".`
        }
      });
      continue;
    }

    // Tier 2: exposed targetNodeAttributes match against current live nodes.
    const recordedAttrs = recording.action.targetNodeAttributes;
    if (recordedAttrs === undefined || Object.keys(recordedAttrs).length === 0) {
      continue;
    }

    const sortedNodes = [...workingMemory.nodes.values()].sort((left, right) =>
      compareCodeUnits(left.nodeId, right.nodeId)
    );
    for (const liveNode of sortedNodes) {
      if (liveNode.attributes.disabled === true) continue;
      if (!liveNode.actions.includes(actionName)) continue;
      if (isSameFailedAttempt(input, actionName, liveNode.nodeId)) continue;

      const attrScore = scoreExposedNodeAttributes(recordedAttrs, liveNode, environment);
      if (attrScore === undefined) continue;

      const params = sanitizeRecordedParams(recording.action.params, liveNode.nodeId);
      const safety = resolveSafetyForLookup(
        recording.action.safety,
        actionName,
        liveNode,
        params,
        environment,
        knowledgeBase
      );
      const actionKey = buildActionKey(actionName, liveNode.nodeId, params);

      candidates.push({
        tier: 1,
        exactAllKeys: attrScore.exactAllKeys,
        recordedAtMs: recording.recordedAtMs,
        match: {
          action: actionName,
          targetNodeId: liveNode.nodeId,
          params,
          safety,
          actionKey,
          recordingStepIndex: recording.stepIndex,
          matchKind: "node_attributes",
          matchedAttributeCount: attrScore.matchedCount,
          rationale: `Recovered action "${actionName}" on node "${liveNode.nodeId}" from prior offline recording step ${String(recording.stepIndex)} matching ${String(attrScore.matchedCount)} exposed node attribute(s).`
        }
      });
    }
  }

  if (candidates.length === 0) {
    return undefined;
  }

  candidates.sort((left, right) => {
    if (left.tier !== right.tier) return left.tier - right.tier;
    if (left.exactAllKeys !== right.exactAllKeys) return left.exactAllKeys ? -1 : 1;
    if (left.match.matchedAttributeCount !== right.match.matchedAttributeCount) {
      return right.match.matchedAttributeCount - left.match.matchedAttributeCount;
    }
    if (left.recordedAtMs !== right.recordedAtMs) {
      return right.recordedAtMs - left.recordedAtMs;
    }
    if (left.match.recordingStepIndex !== right.match.recordingStepIndex) {
      return right.match.recordingStepIndex - left.match.recordingStepIndex;
    }
    return compareCodeUnits(left.match.actionKey, right.match.actionKey);
  });

  return candidates[0]?.match;
}
