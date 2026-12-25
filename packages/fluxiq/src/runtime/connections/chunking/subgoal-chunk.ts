import { methodRuleSchema, serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type {
  ConditionClause,
  ContrastiveProofTree,
  FactAtom,
  MethodRule,
  MethodStep,
  RuleProvenance
} from "@fluxiq/contracts/connections";
import { environmentNodeKeyDigest } from "@fluxiq/contracts/environment-nodes";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { compileTraceToMethodRule } from "./compile-chunk.ts";
import type { ChunkCompilationInput } from "./types.ts";

/** Boundary category marking a composable subgoal split inside a verified trace. */
export type SubgoalBoundaryKind =
  | "lifecycle_transition"
  | "container_boundary"
  | "tolerance_reached"
  | "recovery_completed";

/** One detected subgoal boundary located after action step index `stepIndex`. */
export type SubgoalBoundary = {
  readonly stepIndex: number;
  readonly kind: SubgoalBoundaryKind;
  readonly postcondition: FactAtom;
  readonly reason: string;
};

/** Declared numeric target used to recognize `tolerance_reached` boundaries. */
export type SubgoalToleranceTarget = {
  readonly nodeId: string;
  readonly metric: string;
  readonly targetValue: number;
  readonly tolerance: number;
};

/** Input for hierarchical subgoal-segmented chunk compilation. */
export type HierarchicalChunkCompilationInput = ChunkCompilationInput & {
  readonly toleranceTargets?: readonly SubgoalToleranceTarget[];
};

/** Composable hierarchical chunk compilation output preserving full `MethodLineage`. */
export type HierarchicalChunkCompilationResult = {
  readonly rootChunk: MethodRule;
  readonly subChunks: readonly MethodRule[];
  readonly boundaries: readonly SubgoalBoundary[];
  readonly allChunks: readonly MethodRule[];
};

const CONTAINER_ROLES = new Set<string>([
  "dialog",
  "container",
  "panel",
  "modal",
  "drawer",
  "region"
]);

const ERROR_STATES = new Set<string>([
  "error",
  "failed",
  "blocked",
  "stalled",
  "validation_error",
  "auth_gate",
  "unavailable",
  "expired"
]);

const CLEAN_STATES = new Set<string>([
  "active",
  "ready",
  "completed",
  "verified",
  "confirmed",
  "ok",
  "unlocked"
]);

function readLifecycleMap(wm: WorkingMemoryState): Map<string, string> {
  const map = new Map<string, string>();
  for (const obs of wm.observationsByPredicate.get("lifecycle_state") ?? []) {
    if (obs.truth !== "true") continue;
    const nodeArg = obs.args[0];
    const stateArg = obs.args[1];
    if (nodeArg?.kind === "nodeId" && stateArg?.kind === "literal" && typeof stateArg.value === "string") {
      map.set(nodeArg.nodeId, stateArg.value);
    }
  }
  for (const [nodeId, node] of wm.nodes.entries()) {
    if (!map.has(nodeId) && typeof node.attributes.lifecycleState === "string") {
      map.set(nodeId, node.attributes.lifecycleState);
    } else if (!map.has(nodeId) && typeof node.attributes.status === "string") {
      map.set(nodeId, node.attributes.status.toLowerCase());
    }
  }
  return map;
}

function readContainerIds(wm: WorkingMemoryState): Set<string> {
  const ids = new Set<string>();
  for (const [nodeId, node] of wm.nodes.entries()) {
    const role = typeof node.attributes.role === "string" ? node.attributes.role.toLowerCase() : "";
    if (CONTAINER_ROLES.has(role)) {
      ids.add(nodeId);
    }
  }
  return ids;
}

function hasFaultMarker(wm: WorkingMemoryState): boolean {
  for (const obs of wm.observations) {
    if (obs.truth !== "true") continue;
    if (obs.predicate === "view_blocked" || obs.predicate === "stalled" || obs.predicate === "failure_kind") {
      return true;
    }
    if (obs.predicate === "phrase_concept") {
      const val = obs.args[1];
      if (val?.kind === "literal" && typeof val.value === "string" && ERROR_STATES.has(val.value)) {
        return true;
      }
    }
  }
  for (const node of wm.nodes.values()) {
    const status = typeof node.attributes.status === "string" ? node.attributes.status.toLowerCase() : "";
    if (ERROR_STATES.has(status)) return true;
  }
  return false;
}

/**
 * Detects composable subgoal boundaries across sequential working-memory snapshots:
 * lifecycle state transitions, container/dialog entry or exit, numeric tolerance reached,
 * and completed fault recovery.
 */
export function detectSubgoalBoundaries(input: {
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly workingMemories: readonly WorkingMemoryState[];
  readonly toleranceTargets?: readonly SubgoalToleranceTarget[];
}): readonly SubgoalBoundary[] {
  const boundaries: SubgoalBoundary[] = [];
  const { workingMemories } = input;
  const maxStepIndex = Math.min(input.proofTrees.length, Math.max(0, workingMemories.length - 1));

  for (let stepIdx = 0; stepIdx < maxStepIndex; stepIdx += 1) {
    const before = workingMemories[stepIdx];
    const after = workingMemories[stepIdx + 1];
    if (before === undefined || after === undefined) continue;

    // 1. Recovery completed (highest priority when transitioning out of fault/error state)
    const beforeFault = hasFaultMarker(before);
    const afterFault = hasFaultMarker(after);
    if (beforeFault && !afterFault) {
      boundaries.push({
        stepIndex: stepIdx,
        kind: "recovery_completed",
        postcondition: {
          predicate: "subgoal_recovered",
          args: [{ kind: "literal", value: after.context.screen ?? after.snapshotId }]
        },
        reason: "Transitioned from a fault/blocked state back to a clean observable state."
      });
      continue;
    }

    // 2. Tolerance reached
    let matchedTolerance = false;
    for (const target of input.toleranceTargets ?? []) {
      const node = after.nodes.get(target.nodeId);
      const val = node?.attributes[target.metric];
      if (typeof val === "number" && Math.abs(val - target.targetValue) <= target.tolerance) {
        const prevVal = before.nodes.get(target.nodeId)?.attributes[target.metric];
        const wasOutside =
          typeof prevVal !== "number" || Math.abs(prevVal - target.targetValue) > target.tolerance;
        if (wasOutside) {
          boundaries.push({
            stepIndex: stepIdx,
            kind: "tolerance_reached",
            postcondition: {
              predicate: "metric_in_tolerance",
              args: [
                { kind: "literal", value: target.metric },
                { kind: "literal", value: target.targetValue }
              ]
            },
            reason: `Metric "${target.metric}" entered tolerance ±${String(target.tolerance)} of ${String(target.targetValue)}.`
          });
          matchedTolerance = true;
          break;
        }
      }
    }
    if (!matchedTolerance) {
      for (const obs of after.observationsByPredicate.get("converging_to") ?? []) {
        const etaArg = obs.args[4];
        if (etaArg?.kind === "literal" && etaArg.value === 0) {
          const metricArg = obs.args[1];
          const targetArg = obs.args[2];
          if (metricArg?.kind === "literal" && targetArg?.kind === "literal") {
            boundaries.push({
              stepIndex: stepIdx,
              kind: "tolerance_reached",
              postcondition: {
                predicate: "metric_in_tolerance",
                args: [metricArg, targetArg]
              },
              reason: "Observed converging_to with etaMs=0."
            });
            matchedTolerance = true;
            break;
          }
        }
      }
    }
    if (matchedTolerance) continue;

    // 3. Container / dialog entry or exit
    const beforeContainers = readContainerIds(before);
    const afterContainers = readContainerIds(after);
    const enteredContainer = [...afterContainers].sort(compareCodeUnits).find((id) => !beforeContainers.has(id));
    const exitedContainer = [...beforeContainers].sort(compareCodeUnits).find((id) => !afterContainers.has(id));
    const contextContainerChanged =
      before.context.container !== after.context.container ||
      before.context.dialog !== after.context.dialog;
    if (enteredContainer !== undefined || exitedContainer !== undefined || contextContainerChanged) {
      const marker =
        enteredContainer !== undefined
          ? "entered_container"
          : exitedContainer !== undefined
            ? "exited_container"
            : "container_transition";
      boundaries.push({
        stepIndex: stepIdx,
        kind: "container_boundary",
        postcondition: {
          predicate: marker,
          args: [{ kind: "literal", value: after.context.container ?? after.context.dialog ?? after.context.screen ?? "container" }]
        },
        reason: `Detected container boundary (${marker}).`
      });
      continue;
    }

    // 4. Lifecycle transition
    const beforeLifecycle = readLifecycleMap(before);
    const afterLifecycle = readLifecycleMap(after);
    for (const nodeId of [...afterLifecycle.keys()].sort(compareCodeUnits)) {
      const prevState = beforeLifecycle.get(nodeId);
      const nextState = afterLifecycle.get(nodeId)!;
      if (prevState !== undefined && prevState !== nextState && (CLEAN_STATES.has(nextState) || ERROR_STATES.has(nextState))) {
        boundaries.push({
          stepIndex: stepIdx,
          kind: "lifecycle_transition",
          postcondition: {
            predicate: "lifecycle_state",
            args: [
              { kind: "variable", name: "$entity", valueType: "nodeId" },
              { kind: "literal", value: nextState }
            ]
          },
          reason: `Lifecycle transitioned from "${prevState}" to "${nextState}".`
        });
        break;
      }
    }
  }

  return boundaries;
}

function buildCompositeId(baseId: string, subChunkIds: readonly string[]): string {
  const digest = environmentNodeKeyDigest([baseId, ...subChunkIds]).slice(0, 8);
  return `${baseId}.hier.${digest}`;
}

/**
 * Segments a verified multi-step trace at subgoal boundaries (`lifecycle_transition`,
 * `container_boundary`, `tolerance_reached`, `recovery_completed`) into composable
 * sub-`MethodRule`s composed under a root `MethodRule` with `{ kind: "subgoal", ... }` steps
 * and full expandable `MethodLineage`.
 */
export function compileHierarchicalSubgoalChunks(
  input: HierarchicalChunkCompilationInput
): HierarchicalChunkCompilationResult {
  const actionIndices: number[] = [];
  for (let i = 0; i < input.proofTrees.length; i += 1) {
    if (input.proofTrees[i]?.winner?.action !== undefined) {
      actionIndices.push(i);
    }
  }
  if (actionIndices.length === 0) {
    throw new Error("chunking.empty_action_trace: cannot compile hierarchical chunks without winning actions.");
  }

  const allBoundaries = detectSubgoalBoundaries({
    proofTrees: input.proofTrees,
    workingMemories: input.workingMemories,
    ...(input.toleranceTargets !== undefined ? { toleranceTargets: input.toleranceTargets } : {})
  });

  // Keep only internal boundaries that split before the final action step.
  const lastActionIdx = actionIndices[actionIndices.length - 1]!;
  const splitBoundaries = allBoundaries.filter(
    (boundary) => boundary.stepIndex < lastActionIdx && actionIndices.some((idx) => idx <= boundary.stepIndex)
  );

  // If no internal split boundary exists, compile one standard chunk.
  if (splitBoundaries.length === 0) {
    const single = compileTraceToMethodRule(input);
    return {
      rootChunk: single.chunk,
      subChunks: [],
      boundaries: allBoundaries,
      allChunks: [single.chunk]
    };
  }

  const segments: Array<{
    readonly proofTrees: ContrastiveProofTree[];
    readonly workingMemories: WorkingMemoryState[];
    readonly boundary?: SubgoalBoundary;
  }> = [];

  let cursor = 0;
  for (const boundary of splitBoundaries) {
    const segmentTrees: ContrastiveProofTree[] = [];
    const segmentMemories: WorkingMemoryState[] = [];
    for (let i = cursor; i <= boundary.stepIndex; i += 1) {
      const tree = input.proofTrees[i];
      if (tree !== undefined) segmentTrees.push(tree);
      const wm = input.workingMemories[i];
      if (wm !== undefined) segmentMemories.push(wm);
    }
    if (segmentTrees.some((tree) => tree.winner?.action !== undefined)) {
      segments.push({ proofTrees: segmentTrees, workingMemories: segmentMemories, boundary });
      cursor = boundary.stepIndex + 1;
    }
  }

  const tailTrees = input.proofTrees.slice(cursor);
  const tailMemories = input.workingMemories.slice(cursor);
  if (tailTrees.some((tree) => tree.winner?.action !== undefined)) {
    segments.push({ proofTrees: tailTrees, workingMemories: tailMemories });
  }

  if (segments.length <= 1) {
    const single = compileTraceToMethodRule(input);
    return {
      rootChunk: single.chunk,
      subChunks: [],
      boundaries: allBoundaries,
      allChunks: [single.chunk]
    };
  }

  const fullFlat = compileTraceToMethodRule(input);
  const baseId = input.chunkId ?? fullFlat.chunk.id;
  const subChunks: MethodRule[] = [];
  const compositeSteps: MethodStep[] = [];
  const allDerivedRules = new Set<string>(fullFlat.derivedFromRules);
  const allDerivedObs = new Set<string>(fullFlat.derivedFromObservationIds);

  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const segment = segments[segIdx]!;
    const terminalSubGoalPredicate = `${fullFlat.chunk.goal.predicate}_segment_${String(segIdx)}`;
    const subGoalAtom: FactAtom =
      segment.boundary?.postcondition ?? {
        predicate: terminalSubGoalPredicate,
        args: [...fullFlat.chunk.goal.args]
      };
    const subGoalVerify: ConditionClause[] =
      segment.boundary !== undefined
        ? [{ atom: segment.boundary.postcondition, expectedTruth: "true" }]
        : [{ atom: subGoalAtom, expectedTruth: "true" }];

    const compiled = compileTraceToMethodRule({
      ...input,
      chunkId: `${baseId}.sub${String(segIdx)}`,
      name: `${input.name ?? baseId} [segment ${String(segIdx)}: ${segment.boundary?.kind ?? "terminal"}]`,
      description:
        segment.boundary?.reason ??
        `Terminal subgoal segment completing "${fullFlat.chunk.goal.predicate}".`,
      goal: {
        id: `${input.goal.id ?? "goal"}.sub${String(segIdx)}`,
        kind: "achieve_facts",
        facts: subGoalVerify,
        ...(input.goal.inputBindings !== undefined ? { inputBindings: input.goal.inputBindings } : {})
      },
      proofTrees: segment.proofTrees,
      workingMemories: segment.workingMemories
    });

    const subChunk = methodRuleSchema.parse({
      ...compiled.chunk,
      goal: subGoalAtom,
      verify: subGoalVerify
    });
    subChunks.push(subChunk);
    allDerivedRules.add(subChunk.id);
    for (const ruleId of subChunk.lineage.derivedFromRules) {
      allDerivedRules.add(ruleId);
    }
    for (const obsId of subChunk.lineage.derivedFromObservationIds) {
      allDerivedObs.add(obsId);
    }

    const bindings: Record<string, FactAtom["args"][number]> = {};
    for (const param of compiled.parameterBindings) {
      bindings[param.variableName] = { kind: "literal", value: param.sampleValue };
    }

    compositeSteps.push({
      kind: "subgoal",
      goal: subGoalAtom,
      ...(Object.keys(bindings).length > 0 ? { bindings } : {})
    });
  }

  const rootId = buildCompositeId(
    baseId,
    subChunks.map((chunk) => chunk.id)
  );
  const createdAtMs = input.createdAtMs ?? fullFlat.chunk.lineage.createdAtMs ?? 0;
  const rootProvenance: RuleProvenance = {
    ...fullFlat.chunk.provenance,
    specificity: fullFlat.chunk.when.length + compositeSteps.length,
    source: input.source ?? "chunking.subgoal_chunk",
    updatedAtMs: createdAtMs
  };

  const rootChunk = methodRuleSchema.parse({
    kind: "method",
    id: rootId,
    name: input.name ?? `Hierarchical chunk for ${input.goal.id ?? fullFlat.chunk.goal.predicate}`,
    description: `Composed from ${String(subChunks.length)} subgoal chunk(s): ${subChunks.map((c) => c.goal.predicate).join(" -> ")}.`,
    layer: input.layer ?? "l2_5_workspace",
    evidenceGrade: input.evidenceGrade ?? "validated",
    provenance: rootProvenance,
    goal: fullFlat.chunk.goal,
    when: fullFlat.chunk.when,
    steps: compositeSteps,
    verify: fullFlat.chunk.verify,
    lineage: {
      derivedFromRules: [...allDerivedRules].sort(compareCodeUnits),
      derivedFromObservationIds: [...allDerivedObs].sort(compareCodeUnits),
      ...(input.compiledFlowId !== undefined ? { compiledFlowId: input.compiledFlowId } : {}),
      createdAtMs
    },
    enabled: true
  });

  // Ensure deterministic serialization invariant across runs.
  void serializeCanonicalJson(rootChunk);

  return {
    rootChunk,
    subChunks,
    boundaries: allBoundaries,
    allChunks: [...subChunks, rootChunk]
  };
}
