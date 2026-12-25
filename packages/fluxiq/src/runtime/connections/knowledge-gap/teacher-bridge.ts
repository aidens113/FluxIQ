import type {
  ActionSafetyLevel,
  ContrastiveProofTree,
  GoalSpec,
  KnowledgeGap
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  isAttributeExposedToReasoner,
  isEnvironmentNodeAttributeShown
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentActionCall,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import type { InferenceState } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { buildActionKey } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import { findActionInRecordings } from "./recording-lookup.ts";
import {
  DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES,
  selectSafeProbeCandidate
} from "./safe-prober.ts";
import type {
  KnowledgeGapPersonOption,
  KnowledgeGapPersonQuestion,
  KnowledgeGapResolution,
  KnowledgeGapTeacherActionSummary,
  KnowledgeGapTeacherNodeSummary,
  KnowledgeGapTeacherProposal,
  KnowledgeGapTeacherRequest,
  KnowledgeGapTeacherRunnerUpSummary,
  ResolveKnowledgeGapInput
} from "./types.ts";

const EMPTY_TRIED_PROBES: ReadonlySet<string> = new Set<string>();

function cloneJsonValue(value: JsonValue): JsonValue {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonValue(item));
  }
  const copy: Record<string, JsonValue> = {};
  for (const key of Object.keys(value).sort(compareCodeUnits)) {
    const entry = value[key];
    if (entry !== undefined) {
      copy[key] = cloneJsonValue(entry);
    }
  }
  return copy;
}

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

function extractTeacherSafeNodeAttributes(
  environment: Environment,
  node: WorkingMemoryNodeSnapshot
): Readonly<Record<string, JsonValue>> {
  const secretNames = new Set<string>(node.secretAttributeNames);
  const exposed: Record<string, JsonValue> = {};

  for (const attrName of Object.keys(node.attributes).sort(compareCodeUnits)) {
    if (secretNames.has(attrName)) continue;
    const decl = environment.attributes[attrName];
    if (decl === undefined) continue;
    if (!isAttributeExposedToReasoner(decl)) continue;
    if (!isEnvironmentNodeAttributeShown(decl)) continue;
    const value = node.attributes[attrName];
    if (value !== undefined) {
      exposed[attrName] = cloneJsonValue(value);
    }
  }

  return Object.freeze(exposed);
}

/**
 * Builds a strictly ref-free, secret-free `KnowledgeGapTeacherRequest` containing ONLY:
 * - the narrow `KnowledgeGap` and active `GoalSpec`,
 * - visible node summaries (Core `nodeId`, exposed model-visible attributes, offered actions),
 * - declared environment action summaries, and
 * - contrastive runner-up summaries from the proof tree.
 */
export function buildKnowledgeGapTeacherRequest(params: {
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly goal: GoalSpec;
  readonly gap: KnowledgeGap;
  readonly proofTree?: ContrastiveProofTree;
}): KnowledgeGapTeacherRequest {
  const { environment, workingMemory, goal, gap, proofTree } = params;

  const nodes: KnowledgeGapTeacherNodeSummary[] = [...workingMemory.nodes.values()]
    .sort((left, right) => compareCodeUnits(left.nodeId, right.nodeId))
    .map((node) => ({
      nodeId: node.nodeId,
      ...(node.parentId !== undefined ? { parentId: node.parentId } : {}),
      childIds: [...node.childIds],
      attributes: extractTeacherSafeNodeAttributes(environment, node),
      actions: [...node.actions]
    }));

  const availableActions: KnowledgeGapTeacherActionSummary[] = Object.keys(environment.actions)
    .sort(compareCodeUnits)
    .flatMap((name) => {
      const decl = environment.actions[name];
      if (decl === undefined) return [];
      return [
        {
          name,
          description: decl.description,
          returns: decl.returns ?? "view",
          ...(decl.lasting !== undefined ? { lasting: decl.lasting } : {})
        }
      ];
    });

  const contrastiveRunnerUps: KnowledgeGapTeacherRunnerUpSummary[] = (
    proofTree?.runnerUps ?? []
  ).map((entry) => ({
    ruleId: entry.ruleId,
    ruleKind: entry.ruleKind,
    layer: entry.layer,
    evidenceGrade: entry.evidenceGrade,
    reason: entry.reason,
    ...(entry.failedConditions !== undefined ? { failedConditions: entry.failedConditions } : {}),
    ...(entry.detail !== undefined ? { detail: entry.detail } : {})
  }));

  const contextCopy: Record<string, string> = {};
  for (const key of Object.keys(workingMemory.context).sort(compareCodeUnits)) {
    const value = workingMemory.context[key];
    if (value !== undefined) {
      contextCopy[key] = value;
    }
  }

  return {
    environmentId: environment.id,
    environmentTitle: environment.title,
    stepIndex: workingMemory.stepIndex,
    snapshotId: workingMemory.snapshotId,
    stateSignature: workingMemory.stateSignature,
    goal,
    gap,
    context: Object.freeze(contextCopy),
    nodes,
    availableActions,
    contrastiveRunnerUps
  };
}

type ValidatedTeacherProposal =
  | {
      readonly ok: true;
      readonly action: string;
      readonly targetNodeId?: string;
      readonly params: Readonly<Record<string, JsonValue>>;
      readonly safety: ActionSafetyLevel;
      readonly actionKey: string;
      readonly rationale?: string;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

function resolveTeacherActionSafety(
  environment: Environment,
  actionName: string,
  targetNode: WorkingMemoryNodeSnapshot | undefined,
  params: Readonly<Record<string, JsonValue>>
): ActionSafetyLevel {
  const decl = environment.actions[actionName];
  if (decl?.lasting !== undefined) {
    return "lasting";
  }
  if (environment.lastingAct !== undefined) {
    const call: EnvironmentActionCall = {
      action: actionName,
      params: { ...params },
      nodes: targetNode !== undefined ? { target: toAttributeMap(targetNode.attributes) } : {}
    };
    try {
      if (environment.lastingAct(call) !== undefined) {
        return "lasting";
      }
    } catch {
      return "lasting";
    }
  }
  return decl?.returns === "data" ? "read_only" : "reversible";
}

function validateTeacherProposal(
  proposal: Extract<KnowledgeGapTeacherProposal, { readonly status: "proposed" }>,
  environment: Environment,
  workingMemory: WorkingMemoryState
): ValidatedTeacherProposal {
  if (!Object.hasOwn(environment.actions, proposal.action)) {
    return {
      ok: false,
      reason: `Teacher proposed undeclared action "${proposal.action}" on environment "${environment.id}".`
    };
  }
  const decl = environment.actions[proposal.action];
  if (decl === undefined) {
    return {
      ok: false,
      reason: `Teacher proposed unavailable action "${proposal.action}".`
    };
  }

  let targetNode: WorkingMemoryNodeSnapshot | undefined;
  if (proposal.targetNodeId !== undefined) {
    targetNode = workingMemory.nodes.get(proposal.targetNodeId);
    if (targetNode === undefined) {
      return {
        ok: false,
        reason: `Teacher proposed unknown target nodeId "${proposal.targetNodeId}" not present in working memory.`
      };
    }
    if (targetNode.attributes.disabled === true) {
      return {
        ok: false,
        reason: `Teacher proposed disabled target node "${proposal.targetNodeId}".`
      };
    }
    if (!targetNode.actions.includes(proposal.action)) {
      return {
        ok: false,
        reason: `Target node "${proposal.targetNodeId}" does not offer action "${proposal.action}".`
      };
    }
  }

  const rawParams = proposal.params ?? {};
  const cleanParams: Record<string, JsonValue> = {};
  for (const key of Object.keys(rawParams).sort(compareCodeUnits)) {
    const value = rawParams[key];
    if (value === undefined) continue;
    if (key === "target" && proposal.targetNodeId !== undefined) {
      if (value !== proposal.targetNodeId) {
        return {
          ok: false,
          reason: `Teacher proposal parameter "target" disagrees with targetNodeId "${proposal.targetNodeId}".`
        };
      }
      continue;
    }
    cleanParams[key] = cloneJsonValue(value);
  }

  const validationPayload: JsonObject =
    proposal.targetNodeId !== undefined
      ? { ...cleanParams, target: proposal.targetNodeId }
      : { ...cleanParams };
  const parsed = decl.params.safeParse(validationPayload);
  if (!parsed.success) {
    return {
      ok: false,
      reason: `Teacher proposal parameters failed schema validation for action "${proposal.action}".`
    };
  }

  const frozenParams = Object.freeze(cleanParams);
  const safety = resolveTeacherActionSafety(environment, proposal.action, targetNode, frozenParams);
  const actionKey = buildActionKey(proposal.action, proposal.targetNodeId, frozenParams);

  return {
    ok: true,
    action: proposal.action,
    ...(proposal.targetNodeId !== undefined ? { targetNodeId: proposal.targetNodeId } : {}),
    params: frozenParams,
    safety,
    actionKey,
    ...(proposal.rationale !== undefined ? { rationale: proposal.rationale } : {})
  };
}

function buildGapExplanation(
  gap: KnowledgeGap,
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState
): string {
  const baseByKind: Record<KnowledgeGap["kind"], string> = {
    unexpected_transition:
      "An unexpected transition changed the active view into a state not handled by current symbolic rules.",
    unknown_action_effect:
      "The available actions in the current view do not have verified transition effects modeled for this goal.",
    missing_entity_grounding:
      "Required concepts or target entities in the goal could not be grounded to any visible node in the current view.",
    precondition_blocked:
      "Matching symbolic rules were prevented from firing because required preconditions or safety guards are not satisfied.",
    missing_decomposition:
      "No known symbolic plan or method decomposes the active goal from the current state."
  };

  const parts: string[] = [baseByKind[gap.kind]];
  if (gap.missingConditions !== undefined && gap.missingConditions.length > 0) {
    const predicates = [...new Set(gap.missingConditions.map((clause) => clause.atom.predicate))]
      .sort(compareCodeUnits)
      .join(", ");
    parts.push(`Missing or unknown conditions: ${predicates}.`);
  }
  const screenContext = workingMemory.context.screen;
  if (screenContext !== undefined && screenContext.length > 0) {
    parts.push(`Current view context: screen="${screenContext}".`);
  }
  parts.push(
    `Derived facts evaluated: ${String(inferenceState.derivedFacts.length)}; visible nodes: ${String(workingMemory.nodes.size)}.`
  );
  return parts.join(" ");
}

/** Builds a clear, human-readable pause question describing the gap and visible options. */
export function buildPersonQuestion(params: {
  readonly gap: KnowledgeGap;
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly reasonForPause: string;
}): KnowledgeGapPersonQuestion {
  const { gap, environment, workingMemory, inferenceState, reasonForPause } = params;
  const options: KnowledgeGapPersonOption[] = [];

  const sortedNodes = [...workingMemory.nodes.values()].sort((left, right) =>
    compareCodeUnits(left.nodeId, right.nodeId)
  );

  for (const node of sortedNodes) {
    if (node.attributes.disabled === true) continue;
    const safeAttrs = extractTeacherSafeNodeAttributes(environment, node);
    const labelValue = safeAttrs.label;
    const targetLabel = typeof labelValue === "string" && labelValue.length > 0 ? labelValue : undefined;

    for (const actionName of [...node.actions].sort(compareCodeUnits)) {
      const decl = environment.actions[actionName];
      if (decl === undefined) continue;
      const isLasting =
        resolveTeacherActionSafety(environment, actionName, node, {}) === "lasting";
      options.push({
        action: actionName,
        targetNodeId: node.nodeId,
        ...(targetLabel !== undefined ? { targetLabel } : {}),
        isLasting,
        description:
          targetLabel !== undefined
            ? `${actionName} on "${targetLabel}" (${node.nodeId}): ${decl.description}`
            : `${actionName} on node ${node.nodeId}: ${decl.description}`
      });
    }
  }

  const prompt =
    options.length > 0
      ? `How should this run proceed from step ${String(gap.stepIndex)}? Choose one of the ${String(options.length)} available option(s) or update the current view.`
      : `No enabled actions are available at step ${String(gap.stepIndex)}. Please inspect the environment and provide guidance.`;

  return {
    gapId: gap.id,
    gapKind: gap.kind,
    stepIndex: gap.stepIndex,
    summary: gap.summary,
    explanation: buildGapExplanation(gap, inferenceState, workingMemory),
    prompt,
    options,
    reasonForPause
  };
}

/**
 * Resolves an open-world `KnowledgeGap` using the deterministic escalation order:
 * 1. `offline_recording` (stored trace lookup, $0.00, 0 live actions),
 * 2. `safe_probe` (fail-closed non-lasting `explorable: true` action only),
 * 3. `teacher` (ONLY when `teacherOnGap === "auto"` and `teacherPort` is supplied; strictly ref/secret-free request and validated proposal),
 * 4. `waiting_for_person` (clear human-readable pause question with available options).
 *
 * Callers MUST still pass any resolved action through `repeatGuard` and `authorizeSymbolicAction`.
 */
export async function resolveKnowledgeGap(
  input: ResolveKnowledgeGapInput
): Promise<KnowledgeGapResolution> {
  const {
    gap,
    environment,
    workingMemory,
    inferenceState,
    goal,
    recordings,
    triedProbeKeys,
    teacherOnGap,
    teacherPort,
    proofTree,
    consecutiveNoProgressProbes = 0,
    maxConsecutiveNoProgressProbes = DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES
  } = input;

  // 1. Offline recording lookup ($0.00, 0 live actions)
  if (recordings !== undefined && recordings.length > 0) {
    const matched = findActionInRecordings({
      gap,
      workingMemory,
      recordings,
      environment,
      knowledgeBase: input.inferenceState.kb
    });
    if (matched !== undefined) {
      return {
        status: "resolved",
        source: "offline_recording",
        action: matched.action,
        ...(matched.targetNodeId !== undefined ? { targetNodeId: matched.targetNodeId } : {}),
        params: matched.params,
        safety: matched.safety,
        actionKey: matched.actionKey,
        recordingStepIndex: matched.recordingStepIndex,
        matchKind: matched.matchKind,
        rationale: matched.rationale
      };
    }
  }

  // 2. Fail-closed goal-guided safe probing (ONLY non-lasting `explorable: true` without consequences,
  // bounded by consecutive no-progress probes so passive loops escalate cleanly)
  const probeBudgetExhausted = consecutiveNoProgressProbes >= maxConsecutiveNoProgressProbes;
  const probe = probeBudgetExhausted
    ? undefined
    : selectSafeProbeCandidate({
        environment,
        workingMemory,
        triedProbeKeys: triedProbeKeys ?? EMPTY_TRIED_PROBES,
        knowledgeBase: input.inferenceState.kb,
        goal,
        inferenceState
      });
  if (probe !== undefined) {
    return {
      status: "resolved",
      source: "safe_probe",
      action: probe.action,
      ...(probe.targetNodeId !== undefined ? { targetNodeId: probe.targetNodeId } : {}),
      params: probe.params,
      safety: probe.safety,
      actionKey: probe.actionKey,
      probeKey: probe.probeKey,
      rationale: probe.rationale
    };
  }

  // 3. Optional Teacher-on-Gap escalation (ONLY when teacherOnGap === "auto" and port supplied)
  let teacherAttempted = false;
  let teacherDeclineReason: string | undefined;
  let invalidProposalReason: string | undefined;

  if (teacherOnGap === "auto" && teacherPort !== undefined) {
    teacherAttempted = true;
    const request = buildKnowledgeGapTeacherRequest({
      environment,
      workingMemory,
      goal,
      gap,
      ...(proofTree !== undefined ? { proofTree } : {})
    });

    const proposal = await teacherPort.proposeResolution(request);
    if (proposal.status === "proposed") {
      const validated = validateTeacherProposal(proposal, environment, workingMemory);
      if (validated.ok) {
        return {
          status: "resolved",
          source: "teacher",
          action: validated.action,
          ...(validated.targetNodeId !== undefined
            ? { targetNodeId: validated.targetNodeId }
            : {}),
          params: validated.params,
          safety: validated.safety,
          actionKey: validated.actionKey,
          request,
          ...(validated.rationale !== undefined ? { rationale: validated.rationale } : {})
        };
      }
      invalidProposalReason = validated.reason;
    } else {
      teacherDeclineReason = proposal.reason;
    }
  }

  // 4. Clean `waiting_for_person` fallback
  const probeLimitNote = probeBudgetExhausted
    ? ` (stopped safe probing after ${String(consecutiveNoProgressProbes)} consecutive no-progress probe(s))`
    : "";
  let reasonForPause: string;
  if (teacherOnGap === "off") {
    reasonForPause =
      `Teacher escalation is turned off (teacherOnGap: "off") and no offline recording or safe probe could resolve this gap${probeLimitNote}.`;
  } else if (teacherPort === undefined) {
    reasonForPause =
      `No teacher port is configured and no offline recording or safe probe could resolve this gap${probeLimitNote}.`;
  } else if (invalidProposalReason !== undefined) {
    reasonForPause = `Teacher proposal was refused because it is invalid: ${invalidProposalReason}${probeLimitNote}`;
  } else {
    reasonForPause = `Teacher declined to resolve this gap: ${teacherDeclineReason ?? "no reason given"}${probeLimitNote}`;
  }

  const question = buildPersonQuestion({
    gap,
    environment,
    workingMemory,
    inferenceState,
    reasonForPause
  });

  return {
    status: "waiting_for_person",
    gap,
    question,
    teacherAttempted,
    ...(teacherDeclineReason !== undefined ? { teacherDeclineReason } : {}),
    ...(invalidProposalReason !== undefined ? { invalidProposalReason } : {})
  };
}
