import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import {
  isEnvironmentNodeReference,
  type Environment,
  type EnvironmentActions,
  type EnvironmentNode,
  type EnvironmentNodeAttributeMap,
  type EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import {
  environmentNodeRules,
  environmentViewNodes,
  matchEnvironmentNode,
  type EnvironmentNodeIdentityRecord,
  type EnvironmentNodeRules
} from "../../environment-nodes/index.ts";
import { automationStudioSecretNamedKey } from "../../loop-limits/index.ts";
import { ingestEnvironmentView, type WorkingMemoryState } from "../working-memory/index.ts";
import type { StepTargetDisambiguator, SymbolicRecordedStep } from "./types.ts";

/** Resolved target lookup result returned by `resolveCompiledStepTarget`. */
export type CompiledStepTargetResolution =
  | { readonly status: "matched"; readonly node: EnvironmentNode; readonly score: number }
  | { readonly status: "ambiguous"; readonly nodes: readonly EnvironmentNode[] }
  | { readonly status: "none" };

function buildParentMapByNode(view: EnvironmentView): ReadonlyMap<EnvironmentNode, EnvironmentNode> {
  const parents = new Map<EnvironmentNode, EnvironmentNode>();
  const stack: EnvironmentNode[] = [...view.nodes];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const children = node.children;
    if (children === undefined || children.length === 0) continue;
    for (const child of children) {
      parents.set(child, node);
      stack.push(child);
    }
  }
  return parents;
}

function getAncestorAtDepth(
  node: EnvironmentNode,
  parentMap: ReadonlyMap<EnvironmentNode, EnvironmentNode>,
  depth: number
): EnvironmentNode | undefined {
  let current: EnvironmentNode | undefined = node;
  for (let step = 0; step <= depth; step += 1) {
    if (current === undefined) return undefined;
    current = parentMap.get(current);
  }
  return current;
}

function sanitizeAncestorAttributes<A extends EnvironmentActions>(
  environment: Environment<A>,
  node: EnvironmentNode,
  explicitSecretNames: ReadonlySet<string>
): EnvironmentNodeAttributeMap {
  const secretSet = new Set(node.secret ?? []);
  const out: EnvironmentNodeAttributeMap = {};
  for (const [attrName, attrValue] of Object.entries(node.attributes ?? {})) {
    if (attrName === "ref" || secretSet.has(attrName)) continue;
    if (explicitSecretNames.has(attrName) || automationStudioSecretNamedKey(attrName)) continue;
    const attrDef = Object.hasOwn(environment.attributes, attrName)
      ? environment.attributes[attrName]
      : undefined;
    if (isEnvironmentNodeReference(attrDef)) continue;
    if (attrValue === undefined || attrValue === null) continue;
    out[attrName] = structuredClone(attrValue);
  }
  return out;
}

function attributeRank<A extends EnvironmentActions>(
  environment: Environment<A>,
  attrName: string
): number {
  const decl = Object.hasOwn(environment.attributes, attrName)
    ? environment.attributes[attrName]
    : undefined;
  const weight = decl !== undefined && "weight" in decl && typeof decl.weight === "number"
    ? decl.weight
    : 0;
  if (weight > 0) return 0;
  if (attrName === "role" || attrName === "kind" || attrName === "label") return 1;
  return 2;
}

function attrValuesEqual(left: unknown, right: unknown): boolean {
  if (left === undefined && right === undefined) return true;
  if (left === undefined || right === undefined) return false;
  return serializeCanonicalJson(left as Parameters<typeof serializeCanonicalJson>[0]) ===
    serializeCanonicalJson(right as Parameters<typeof serializeCanonicalJson>[0]);
}

function ancestorMatchesRecord<A extends EnvironmentActions>(
  environment: Environment<A>,
  ancestor: EnvironmentNode | undefined,
  record: EnvironmentNodeIdentityRecord,
  explicitSecretNames: ReadonlySet<string>
): boolean {
  if (ancestor === undefined) return false;
  const entries = Object.entries(record.attributes);
  if (entries.length === 0) return true;
  const secretSet = new Set(ancestor.secret ?? []);
  for (const [attrName, expectedValue] of entries) {
    if (attrName === "ref" || secretSet.has(attrName)) return false;
    if (explicitSecretNames.has(attrName) || automationStudioSecretNamedKey(attrName)) return false;
    const attrDef = Object.hasOwn(environment.attributes, attrName)
      ? environment.attributes[attrName]
      : undefined;
    if (isEnvironmentNodeReference(attrDef)) return false;
    if (!attrValuesEqual(ancestor.attributes?.[attrName], expectedValue)) return false;
  }
  return true;
}

function filterByAncestors<A extends EnvironmentActions>(
  environment: Environment<A>,
  candidates: readonly EnvironmentNode[],
  parentMap: ReadonlyMap<EnvironmentNode, EnvironmentNode>,
  ancestorRecords: readonly EnvironmentNodeIdentityRecord[] | undefined,
  explicitSecretNames: ReadonlySet<string>
): readonly EnvironmentNode[] {
  if (ancestorRecords === undefined || ancestorRecords.length === 0) return candidates;
  return candidates.filter((candidate) =>
    ancestorRecords.every((record, depth) =>
      ancestorMatchesRecord(
        environment,
        getAncestorAtDepth(candidate, parentMap, depth),
        record,
        explicitSecretNames
      )
    )
  );
}

function canonicalOrderCandidates(
  visibleNodes: readonly EnvironmentNode[],
  matchedNodes: readonly EnvironmentNode[]
): readonly EnvironmentNode[] {
  const matchedSet = new Set<EnvironmentNode>(matchedNodes);
  return visibleNodes.filter((node) => matchedSet.has(node));
}

function findNodeRefByWorkingMemoryId(
  environment: Environment,
  beforeView: EnvironmentView,
  targetNodeId: string,
  stepIndex: number
): string | undefined {
  const wm = ingestEnvironmentView({ environment, view: beforeView, viewSequence: stepIndex });
  return wm.resolveRef(targetNodeId);
}

/**
 * Computes a minimal, secret-free `StepTargetDisambiguator` when `targetIdentityRecord`
 * matches multiple visible nodes in `beforeView`. Returns `undefined` when the base
 * identity is already unique or when the recorded target cannot be identified safely.
 */
export function computeStepTargetDisambiguator<A extends EnvironmentActions>(params: {
  readonly environment: Environment<A>;
  readonly rules: EnvironmentNodeRules;
  readonly beforeView: EnvironmentView;
  readonly targetIdentityRecord: EnvironmentNodeIdentityRecord;
  readonly targetNodeId: string | undefined;
  readonly stepIndex: number;
  readonly explicitSecretNames: ReadonlySet<string>;
}): StepTargetDisambiguator | undefined {
  const { environment, rules, beforeView, targetIdentityRecord, targetNodeId, stepIndex, explicitSecretNames } = params;
  const visibleNodes = environmentViewNodes(beforeView).filter((node) => node.hidden !== true);
  const match = matchEnvironmentNode(rules, targetIdentityRecord, visibleNodes);
  if (match.status !== "ambiguous" || targetNodeId === undefined) return undefined;

  const targetRef = findNodeRefByWorkingMemoryId(environment, beforeView, targetNodeId, stepIndex);
  if (targetRef === undefined) return undefined;

  const orderedCandidates = canonicalOrderCandidates(visibleNodes, match.nodes);
  const targetNode = orderedCandidates.find((node) => node.ref === targetRef);
  if (targetNode === undefined) return undefined;

  const parentMap = buildParentMapByNode(beforeView);
  const ancestorRecords: EnvironmentNodeIdentityRecord[] = [];
  const visitedAncestors = new Set<EnvironmentNode>([targetNode]);
  let rivals = orderedCandidates.filter((node) => node !== targetNode);

  for (let depth = 0; rivals.length > 0; depth += 1) {
    const targetAnc = getAncestorAtDepth(targetNode, parentMap, depth);
    if (targetAnc === undefined || visitedAncestors.has(targetAnc)) break;
    visitedAncestors.add(targetAnc);

    const targetAttrs = sanitizeAncestorAttributes(environment, targetAnc, explicitSecretNames);
    const rivalAncestors = rivals.map((rival) => getAncestorAtDepth(rival, parentMap, depth));
    const sortedKeys = Object.keys(targetAttrs).sort((left, right) => {
      const rankDiff = attributeRank(environment, left) - attributeRank(environment, right);
      if (rankDiff !== 0) return rankDiff;
      return left < right ? -1 : left > right ? 1 : 0;
    });

    const pickedAttrs: EnvironmentNodeAttributeMap = {};
    let eliminatedAny = false;
    for (const key of sortedKeys) {
      const expected = targetAttrs[key];
      if (expected === undefined) continue;
      const separatesSome = rivals.some((_rival, idx) => {
        const rivalAnc = rivalAncestors[idx];
        return rivalAnc === undefined || !attrValuesEqual(rivalAnc.attributes?.[key], expected);
      });
      if (!separatesSome) continue;
      pickedAttrs[key] = expected;
      eliminatedAny = true;
      rivals = rivals.filter((_rival, idx) => {
        const rivalAnc = rivalAncestors[idx];
        return rivalAnc !== undefined && attrValuesEqual(rivalAnc.attributes?.[key], expected);
      });
      if (rivals.length === 0) break;
    }

    const eliminatedByDepth = !eliminatedAny && rivalAncestors.some((anc) => anc === undefined);
    if (eliminatedByDepth) {
      rivals = rivals.filter((_rival, idx) => rivalAncestors[idx] !== undefined);
    }
    ancestorRecords.push({ attributes: pickedAttrs });
  }

  // Trim trailing empty ancestor entries that did not help narrow rivals.
  while (
    ancestorRecords.length > 0 &&
    Object.keys(ancestorRecords[ancestorRecords.length - 1]!.attributes).length === 0
  ) {
    const candidateTrim = ancestorRecords.slice(0, -1);
    const filteredFull = filterByAncestors(environment, orderedCandidates, parentMap, ancestorRecords, explicitSecretNames);
    const filteredTrim = filterByAncestors(environment, orderedCandidates, parentMap, candidateTrim, explicitSecretNames);
    if (filteredTrim.length !== filteredFull.length) break;
    ancestorRecords.pop();
  }

  const remaining = filterByAncestors(environment, orderedCandidates, parentMap, ancestorRecords, explicitSecretNames);
  if (remaining.length === 1 && remaining[0] === targetNode) {
    return { ancestorIdentityRecords: ancestorRecords };
  }

  const occurrenceIndex = remaining.indexOf(targetNode);
  if (occurrenceIndex < 0) return undefined;
  return {
    ...(ancestorRecords.length > 0 ? { ancestorIdentityRecords: ancestorRecords } : {}),
    occurrenceIndex,
    expectedMatchCount: remaining.length
  };
}

/**
 * Resolves a compiled step's target node against a sanitized pre-step `EnvironmentView`.
 * Uses Core's weighted `matchEnvironmentNode` first, then narrows ambiguous ties using
 * deterministic structural disambiguators (`ancestorIdentityRecords`, `occurrenceIndex`) or
 * exact-signature `expectedDiff.targetNodeId` fallback when enabled. Fails closed on any
 * missing, out-of-bounds, count-mismatched, or non-unique disambiguator.
 */
export function resolveCompiledStepTarget<A extends EnvironmentActions>(params: {
  readonly environment: Environment<A>;
  readonly rules?: EnvironmentNodeRules;
  readonly beforeView: EnvironmentView;
  readonly step: SymbolicRecordedStep;
  readonly beforeWm?: WorkingMemoryState;
  readonly allowExpectedDiffNodeIdFallback?: boolean;
  readonly explicitSecretNames?: ReadonlySet<string>;
}): CompiledStepTargetResolution {
  const { environment, beforeView, step } = params;
  if (step.targetIdentityRecord === undefined) return { status: "none" };
  const rules = params.rules ?? environmentNodeRules(environment);
  const visibleNodes = environmentViewNodes(beforeView).filter((node) => node.hidden !== true);
  const match = matchEnvironmentNode(rules, step.targetIdentityRecord, visibleNodes);

  if (match.status === "none") return { status: "none" };
  if (match.status === "matched") {
    return { status: "matched", node: match.node, score: match.score.normalizedScore };
  }

  const scoreByNode = new Map<EnvironmentNode, number>();
  for (let i = 0; i < match.nodes.length; i += 1) {
    const node = match.nodes[i];
    const score = match.scores[i];
    if (node !== undefined && score !== undefined) {
      scoreByNode.set(node, score.normalizedScore);
    }
  }
  const orderedCandidates = canonicalOrderCandidates(visibleNodes, match.nodes);
  const disambig = step.targetDisambiguator;

  if (disambig !== undefined) {
    const explicitSecrets = params.explicitSecretNames ?? new Set<string>();
    const parentMap =
      disambig.ancestorIdentityRecords !== undefined && disambig.ancestorIdentityRecords.length > 0
        ? buildParentMapByNode(beforeView)
        : new Map<EnvironmentNode, EnvironmentNode>();
    const remaining = filterByAncestors(
      environment,
      orderedCandidates,
      parentMap,
      disambig.ancestorIdentityRecords,
      explicitSecrets
    );

    if (remaining.length === 0) return { status: "none" };
    if (remaining.length === 1) {
      const winner = remaining[0]!;
      return { status: "matched", node: winner, score: scoreByNode.get(winner) ?? 0 };
    }

    if (
      disambig.occurrenceIndex !== undefined &&
      Number.isInteger(disambig.occurrenceIndex) &&
      disambig.occurrenceIndex >= 0 &&
      disambig.occurrenceIndex < remaining.length &&
      (disambig.expectedMatchCount === undefined || remaining.length === disambig.expectedMatchCount)
    ) {
      const winner = remaining[disambig.occurrenceIndex]!;
      return { status: "matched", node: winner, score: scoreByNode.get(winner) ?? 0 };
    }

    return { status: "ambiguous", nodes: remaining };
  }

  if (params.allowExpectedDiffNodeIdFallback === true && step.expectedDiff?.targetNodeId !== undefined) {
    const beforeWm =
      params.beforeWm ??
      ingestEnvironmentView({ environment, view: beforeView, viewSequence: step.stepIndex });
    if (beforeWm.stateSignature === step.beforeViewSignature) {
      const expectedRef = beforeWm.resolveRef(step.expectedDiff.targetNodeId);
      if (expectedRef !== undefined) {
        const matchedByRef = orderedCandidates.filter((node) => node.ref === expectedRef);
        if (matchedByRef.length === 1) {
          const winner = matchedByRef[0]!;
          return { status: "matched", node: winner, score: scoreByNode.get(winner) ?? 0 };
        }
      }
    }
  }

  return { status: "ambiguous", nodes: orderedCandidates };
}
