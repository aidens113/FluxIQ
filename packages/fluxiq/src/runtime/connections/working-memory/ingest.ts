import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { ConceptLexiconEntry, FactTerm, SymbolicObservation } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  environmentNodeSecretNames,
  environmentViewWithoutSecrets,
  isAttributeExposedToReasoner,
  isEnvironmentNodeReference
} from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentNode,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import { analyzeText } from "../grounding/index.ts";
import { emitGridStructure, type StructuralNodeRecord } from "./grid-structure.ts";
import { attachNodeRefMap, mintDeterministicNodeId } from "./node-id.ts";
import { emitRepeatingGroups } from "./repeating-groups.ts";
import { computeStateSignature, computeViewStateDiff } from "./state-diff.ts";
import type {
  IngestEnvironmentViewInput,
  WorkingMemoryGroundingCache,
  WorkingMemoryNodeSnapshot,
  WorkingMemoryState
} from "./types.ts";

export type { WorkingMemoryGroundingCache } from "./types.ts";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;
const SNAPSHOT_SIG_PREFIX_CHARS = 8;
export const MAX_PROSE_GROUNDING_CHARS = 240;
export const GROUND_TEXT_CACHE_MAX_ENTRIES = 16_384;
export const FULL_TEXT_ANALYSIS_CACHE_MAX_ENTRIES = 8_192;
const NON_GROUNDED_STRUCTURAL_ATTRIBUTES = new Set<string>([
  "kind", "layer", "zone", "listRole", "regionRole", "controlShape", "vBand", "visualRank", "origin",
  "struck", "prominence", "visualRole", "iconMeaning", "entityType"
]);
const SCHEME_AUTHORITY_ADDRESS_RE = /^https?:\/\/[^\s]+$/i;
const OPAQUE_SCHEME_ADDRESS_RE = /^(?:mailto:|javascript:)/i;
const ROOT_RELATIVE_PATH_RE = /^\/[^\s]*$/;

/**
 * Returns true when a trimmed string is a pure locator address or root-relative
 * path rather than natural-language prose suitable for lexicon grounding.
 */
export function isPureAddressString(raw: string): boolean {
  return (
    SCHEME_AUTHORITY_ADDRESS_RE.test(raw) ||
    OPAQUE_SCHEME_ADDRESS_RE.test(raw) ||
    ROOT_RELATIVE_PATH_RE.test(raw)
  );
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

type VisibleNodeRecord = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly node: EnvironmentNode;
  readonly childIds: string[];
};

function toJsonValue(value: EnvironmentNodeAttributeValue): JsonValue {
  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    return [...value];
  }
  const copy: Record<string, JsonValue> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") {
      copy[key] = entry;
    }
  }
  return copy;
}

function collectShownActions(environment: Environment): readonly string[] {
  const shown: string[] = [];
  for (const [actionName, declaration] of Object.entries(environment.actions)) {
    if (declaration.offeredOn === "shown") {
      shown.push(actionName);
    }
  }
  shown.sort(compareCodeUnits);
  return shown;
}

function collectNodeActions(
  environment: Environment,
  node: EnvironmentNode,
  shownActions: readonly string[]
): readonly string[] {
  if (node.actions === undefined || node.actions.length === 0) {
    return shownActions;
  }
  const unique = new Set<string>(shownActions);
  for (const actionName of node.actions) {
    if (Object.hasOwn(environment.actions, actionName)) {
      unique.add(actionName);
    }
  }
  return [...unique].sort(compareCodeUnits);
}

type GroundedCacheEntry = {
  readonly sourceNodeId: string;
  readonly sourceIdPrefix: string;
  readonly observations: readonly SymbolicObservation[];
};

type FullTextAnalysisEntry = { readonly normalized: string; readonly lemmas: string } | null;

type GroundingCacheState = {
  readonly groundTextCache: Map<string, GroundedCacheEntry>;
  readonly fullTextAnalysisCache: Map<string, FullTextAnalysisEntry>;
  lexiconRef: readonly ConceptLexiconEntry[] | undefined;
  lexiconSignature: string | undefined;
};

const groundingCacheStates = new WeakMap<WorkingMemoryGroundingCache, GroundingCacheState>();
const lexiconSignatureCache = new WeakMap<readonly ConceptLexiconEntry[], string>();

function getLexiconSignature(lexicon: readonly ConceptLexiconEntry[] | undefined): string {
  if (lexicon === undefined) return "undefined";
  if (lexicon.length === 0) return "[]";
  const cached = lexiconSignatureCache.get(lexicon);
  if (cached !== undefined) return cached;
  const signature = serializeCanonicalJson(lexicon as unknown as JsonValue);
  lexiconSignatureCache.set(lexicon, signature);
  return signature;
}

function setBoundedCacheEntry<V>(map: Map<string, V>, key: string, value: V, maxEntries: number): void {
  if (map.size >= maxEntries && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

function resolveGroundingCache(
  cache: WorkingMemoryGroundingCache | undefined,
  lexicon: readonly ConceptLexiconEntry[] | undefined
): GroundingCacheState | undefined {
  const state = cache !== undefined ? groundingCacheStates.get(cache) : undefined;
  if (state === undefined) return undefined;
  if (state.lexiconSignature === undefined || state.lexiconRef !== lexicon) {
    const nextSignature = getLexiconSignature(lexicon);
    if (state.lexiconSignature !== undefined && state.lexiconSignature !== nextSignature) {
      state.groundTextCache.clear();
      state.fullTextAnalysisCache.clear();
    }
    state.lexiconRef = lexicon;
    state.lexiconSignature = nextSignature;
  }
  return state;
}

/** Creates a bounded, reusable cross-step grounding cache for `ingestEnvironmentView`. */
export function createWorkingMemoryGroundingCache(): WorkingMemoryGroundingCache {
  const state: GroundingCacheState = {
    groundTextCache: new Map<string, GroundedCacheEntry>(),
    fullTextAnalysisCache: new Map<string, FullTextAnalysisEntry>(),
    lexiconRef: undefined,
    lexiconSignature: undefined
  };
  const handle: WorkingMemoryGroundingCache = {
    clear(): void {
      state.groundTextCache.clear();
      state.fullTextAnalysisCache.clear();
      state.lexiconRef = undefined;
      state.lexiconSignature = undefined;
    }
  };
  groundingCacheStates.set(handle, state);
  return handle;
}

type SeenGroundedEntry = {
  readonly textTokens: SymbolicObservation | null;
  readonly emittedAttr: string;
  emittedAttrs?: Set<string>;
};

function isReadOnlyProseNode(node: EnvironmentNode): boolean {
  if (node.actions === undefined || node.actions.length === 0) {
    return true;
  }
  for (const actionName of node.actions) {
    if (actionName !== "read") {
      return false;
    }
  }
  return true;
}

function buildFullTextTokensObservation(
  nodeId: string,
  attribute: string,
  normalized: string,
  lemmas: string,
  stepIndex: number,
  observedAtMs: number
): SymbolicObservation {
  return {
    id: `obs:${String(stepIndex)}:${nodeId}:${attribute}:text_tokens:0`,
    predicate: "text_tokens",
    args: [
      { kind: "nodeId", nodeId },
      { kind: "literal", value: attribute },
      { kind: "literal", value: normalized },
      { kind: "literal", value: lemmas }
    ],
    truth: "true",
    stepIndex,
    observedAtMs,
    nodeId,
    evidenceGrade: "observed_fact",
    source: "grounder:normalize"
  };
}

function cloneTextTokensForAttribute(
  source: SymbolicObservation,
  nodeId: string,
  attribute: string,
  stepIndex: number,
  observedAtMs: number
): SymbolicObservation {
  const nextArgs: FactTerm[] = [...source.args];
  if (nextArgs.length >= 1) nextArgs[0] = { kind: "nodeId", nodeId };
  if (nextArgs.length >= 2) nextArgs[1] = { kind: "literal", value: attribute };
  return { ...source, id: `obs:${String(stepIndex)}:${nodeId}:${attribute}:text_tokens:0`, args: nextArgs, stepIndex, observedAtMs, nodeId };
}

function appendClonedGroundedObservations(
  cached: GroundedCacheEntry,
  targetNodeId: string,
  stepIndex: number,
  observedAtMs: number,
  out: SymbolicObservation[],
  skipTextTokens = false
): void {
  const { sourceNodeId, sourceIdPrefix, observations } = cached;
  if (observations.length === 0) return;
  const targetTerm: FactTerm = { kind: "nodeId", nodeId: targetNodeId };
  const targetIdPrefix = `obs:${String(stepIndex)}:${targetNodeId}:`;
  for (let idx = 0; idx < observations.length; idx += 1) {
    const obs = observations[idx]!;
    if (skipTextTokens && obs.predicate === "text_tokens") {
      continue;
    }
    let nextId: string;
    if (obs.id.startsWith(sourceIdPrefix)) {
      nextId = `${targetIdPrefix}${obs.id.slice(sourceIdPrefix.length)}`;
    } else if (obs.id.includes(sourceNodeId)) {
      nextId = obs.id.replace(sourceNodeId, targetNodeId);
    } else {
      nextId = `${obs.id}:${targetNodeId}`;
    }
    const nextArgs: FactTerm[] = new Array(obs.args.length);
    for (let argIdx = 0; argIdx < obs.args.length; argIdx += 1) {
      const arg = obs.args[argIdx]!;
      nextArgs[argIdx] = arg.kind === "nodeId" && arg.nodeId === sourceNodeId ? targetTerm : arg;
    }
    out.push({
      ...obs,
      id: nextId,
      args: nextArgs,
      stepIndex,
      observedAtMs,
      ...(obs.nodeId === sourceNodeId ? { nodeId: targetNodeId } : {})
    });
  }
}

/**
 * Ingests an `EnvironmentView` into an immutable, reasoner-safe `WorkingMemoryState`.
 * Strips all secret values, keeps client `ref` mappings in a private side map, filters
 * attributes through `isAttributeExposedToReasoner`, emits typed `SymbolicObservation`s,
 * invokes optional `groundText` on exposed string attributes, and computes `stateSignature`.
 */
export function ingestEnvironmentView(input: IngestEnvironmentViewInput): WorkingMemoryState {
  const { environment, previous, lexicon, groundText } = input;
  const cleanView = environmentViewWithoutSecrets(input.view);
  const stepIndex = input.viewSequence ?? (previous !== undefined ? previous.stepIndex + 1 : 0);
  const observedAtMs = input.observedAtMs ?? 0;

  const baseCounts = new Map<string, number>();
  const usedIds = new Set<string>();
  const nodeIdToRef = new Map<string, string>();
  const refToNodeId = new Map<string, string>();
  const visibleRecords: VisibleNodeRecord[] = [];
  const rootNodeIds: string[] = [];

  function walkVisible(nodes: readonly EnvironmentNode[], parentId: string | undefined, parentChildren?: string[]): void {
    for (const node of nodes) {
      if (node.hidden === true) continue;
      const nodeId = mintDeterministicNodeId(environment, node, baseCounts, usedIds);
      nodeIdToRef.set(nodeId, node.ref);
      if (!refToNodeId.has(node.ref)) {
        refToNodeId.set(node.ref, nodeId);
      }

      const childIds: string[] = [];
      const record: VisibleNodeRecord = {
        nodeId,
        ...(parentId !== undefined ? { parentId } : {}),
        node,
        childIds
      };
      visibleRecords.push(record);

      if (parentChildren !== undefined) {
        parentChildren.push(nodeId);
      } else {
        rootNodeIds.push(nodeId);
      }

      if (node.children !== undefined && node.children.length > 0) {
        walkVisible(node.children, nodeId, childIds);
      }
    }
  }

  walkVisible(cleanView.nodes, undefined);

  const observations: SymbolicObservation[] = [];
  let observationSeq = 0;

  function emitObservation(
    predicate: string,
    args: readonly FactTerm[],
    nodeId?: string
  ): void {
    const id = `obs_${String(stepIndex)}_${String(observationSeq)}`;
    observationSeq += 1;
    observations.push({
      id,
      predicate,
      args: [...args],
      truth: "true",
      stepIndex,
      observedAtMs,
      ...(nodeId !== undefined ? { nodeId } : {}),
      evidenceGrade: "observed_fact",
      source: "working_memory.ingest"
    });
  }

  const shownActions = collectShownActions(environment);
  const nodeSnapshots = new Map<string, WorkingMemoryNodeSnapshot>();
  const structuralRecords: StructuralNodeRecord[] = [];
  const structuralRecordsById = new Map<string, StructuralNodeRecord>();
  const externalGroundingCache = groundText !== undefined ? resolveGroundingCache(input.groundingCache, lexicon) : undefined;
  const groundTextCache = groundText !== undefined ? (externalGroundingCache?.groundTextCache ?? new Map<string, GroundedCacheEntry>()) : undefined;
  const fullTextAnalysisCache = groundText !== undefined ? (externalGroundingCache?.fullTextAnalysisCache ?? new Map<string, FullTextAnalysisEntry>()) : undefined;
  const seenGroundedTexts = groundText !== undefined ? new Map<string, SeenGroundedEntry>() : undefined;

  function appendGroundedText(
    nodeId: string,
    attribute: string,
    text: string,
    contextPrefix: string,
    readOnlyProse: boolean
  ): void {
    if (
      groundText === undefined ||
      groundTextCache === undefined ||
      fullTextAnalysisCache === undefined ||
      seenGroundedTexts === undefined
    ) {
      return;
    }
    if (NON_GROUNDED_STRUCTURAL_ATTRIBUTES.has(attribute)) {
      return;
    }
    const trimmed = text.trim();
    if (trimmed.length === 0 || isPureAddressString(trimmed)) {
      return;
    }

    const existing = seenGroundedTexts.get(trimmed);
    if (existing !== undefined) {
      const alreadyEmittedForAttr =
        existing.emittedAttr === attribute ||
        (existing.emittedAttrs !== undefined && existing.emittedAttrs.has(attribute));
      if (!alreadyEmittedForAttr && existing.textTokens !== null) {
        observations.push(
          cloneTextTokensForAttribute(existing.textTokens, nodeId, attribute, stepIndex, observedAtMs)
        );
        if (existing.emittedAttrs === undefined) {
          existing.emittedAttrs = new Set<string>([existing.emittedAttr, attribute]);
        } else {
          existing.emittedAttrs.add(attribute);
        }
      }
      return;
    }

    const isCappedProse = readOnlyProse && trimmed.length > MAX_PROSE_GROUNDING_CHARS;
    const semanticText = isCappedProse ? trimmed.slice(0, MAX_PROSE_GROUNDING_CHARS) : text;
    const cacheKey = `${attribute}\u0000${contextPrefix}\u0000${semanticText}`;
    let cached = groundTextCache.get(cacheKey);
    let freshlyGrounded: readonly SymbolicObservation[] | undefined;
    if (cached === undefined) {
      freshlyGrounded = groundText({
        nodeId,
        attribute,
        text: semanticText,
        stepIndex,
        observedAtMs,
        ...(lexicon !== undefined ? { lexicon } : {})
      });
      cached = {
        sourceNodeId: nodeId,
        sourceIdPrefix: `obs:${String(stepIndex)}:${nodeId}:`,
        observations: freshlyGrounded
      };
      setBoundedCacheEntry(groundTextCache, cacheKey, cached, GROUND_TEXT_CACHE_MAX_ENTRIES);
    }

    if (!isCappedProse) {
      const startIndex = observations.length;
      if (freshlyGrounded !== undefined) {
        for (const obs of freshlyGrounded) {
          observations.push(obs);
        }
      } else {
        appendClonedGroundedObservations(cached, nodeId, stepIndex, observedAtMs, observations);
      }
      let firstTextTokens: SymbolicObservation | null = null;
      for (let idx = startIndex; idx < observations.length; idx += 1) {
        const obs = observations[idx]!;
        if (obs.predicate === "text_tokens") {
          firstTextTokens = obs;
          break;
        }
      }
      seenGroundedTexts.set(trimmed, { textTokens: firstTextTokens, emittedAttr: attribute });
      return;
    }

    let fullAnalysis = fullTextAnalysisCache.get(trimmed);
    if (fullAnalysis === undefined) {
      const analyzed = analyzeText(trimmed);
      fullAnalysis =
        analyzed.tokens.length > 0
          ? {
              normalized: analyzed.normalized,
              lemmas: analyzed.lemmas.join(" ")
            }
          : null;
      setBoundedCacheEntry(
        fullTextAnalysisCache,
        trimmed,
        fullAnalysis,
        FULL_TEXT_ANALYSIS_CACHE_MAX_ENTRIES
      );
    }

    const sourceHasTextTokens = cached.observations.some((obs) => obs.predicate === "text_tokens");
    let emittedFullTextTokens: SymbolicObservation | null = null;
    if (
      fullAnalysis !== null &&
      (sourceHasTextTokens || analyzeText(semanticText).tokens.length === 0)
    ) {
      emittedFullTextTokens = buildFullTextTokensObservation(
        nodeId,
        attribute,
        fullAnalysis.normalized,
        fullAnalysis.lemmas,
        stepIndex,
        observedAtMs
      );
      observations.push(emittedFullTextTokens);
    }

    if (freshlyGrounded !== undefined) {
      for (const obs of freshlyGrounded) {
        if (obs.predicate === "text_tokens") {
          continue;
        }
        observations.push(obs);
      }
    } else {
      appendClonedGroundedObservations(cached, nodeId, stepIndex, observedAtMs, observations, true);
    }
    seenGroundedTexts.set(trimmed, { textTokens: emittedFullTextTokens, emittedAttr: attribute });
  }

  for (const record of visibleRecords) {
    const { nodeId, parentId, node, childIds } = record;
    const isSecret = environmentNodeSecretNames(node as unknown as Record<string, unknown>);
    const secretAttributeNames = Array.isArray(node.secret)
      ? [...node.secret].filter((name): name is string => typeof name === "string").sort(compareCodeUnits)
      : [];
    const actions = collectNodeActions(environment, node, shownActions);
    const readOnlyProse = isReadOnlyProseNode(node);
    if (seenGroundedTexts !== undefined && seenGroundedTexts.size > 0) {
      seenGroundedTexts.clear();
    }
    const nodeRole =
      typeof node.attributes.role === "string" && !isSecret?.("role")
        ? node.attributes.role
        : "";
    const groundContextPrefix = `${nodeRole}\u0000${actions.join(",")}`;

    emitObservation("node_present", [{ kind: "nodeId", nodeId }], nodeId);

    if (parentId !== undefined) {
      emitObservation(
        "child_of",
        [
          { kind: "nodeId", nodeId },
          { kind: "nodeId", nodeId: parentId }
        ],
        nodeId
      );
    }

    const exposedAttributes: Record<string, JsonValue> = {};
    const sortedAttrNames = Object.keys(node.attributes).sort(compareCodeUnits);

    for (const attrName of sortedAttrNames) {
      if (isSecret?.(attrName)) continue;
      const declaration = environment.attributes[attrName];
      if (declaration === undefined) continue;
      if (!isAttributeExposedToReasoner(declaration)) continue;

      const rawValue = node.attributes[attrName];
      if (rawValue === undefined) continue;

      if (isEnvironmentNodeReference(declaration)) {
        if (typeof rawValue === "string") {
          const targetId = refToNodeId.get(rawValue);
          if (targetId !== undefined) {
            exposedAttributes[attrName] = targetId;
            emitObservation(
              "node_attr",
              [
                { kind: "nodeId", nodeId },
                { kind: "literal", value: attrName },
                { kind: "nodeId", nodeId: targetId }
              ],
              nodeId
            );
          }
        } else if (Array.isArray(rawValue)) {
          const resolvedIds: string[] = [];
          for (const item of rawValue) {
            if (typeof item !== "string") continue;
            const targetId = refToNodeId.get(item);
            if (targetId !== undefined) {
              resolvedIds.push(targetId);
              emitObservation(
                "node_attr",
                [
                  { kind: "nodeId", nodeId },
                  { kind: "literal", value: attrName },
                  { kind: "nodeId", nodeId: targetId }
                ],
                nodeId
              );
            }
          }
          if (resolvedIds.length > 0) {
            exposedAttributes[attrName] = resolvedIds;
          }
        }
        continue;
      }

      if (typeof rawValue === "number" && !Number.isFinite(rawValue)) {
        continue;
      }

      exposedAttributes[attrName] = toJsonValue(rawValue);

      if (typeof rawValue === "string" || typeof rawValue === "number" || typeof rawValue === "boolean") {
        emitObservation(
          "node_attr",
          [
            { kind: "nodeId", nodeId },
            { kind: "literal", value: attrName },
            { kind: "literal", value: rawValue }
          ],
          nodeId
        );

        if (typeof rawValue === "string" && rawValue.length > 0 && groundText !== undefined) {
          appendGroundedText(nodeId, attrName, rawValue, groundContextPrefix, readOnlyProse);
        }
      } else if (Array.isArray(rawValue)) {
        for (const item of rawValue) {
          if (typeof item !== "string") continue;
          emitObservation(
            "node_attr",
            [
              { kind: "nodeId", nodeId },
              { kind: "literal", value: attrName },
              { kind: "literal", value: item }
            ],
            nodeId
          );
          if (item.length > 0 && groundText !== undefined) {
            appendGroundedText(nodeId, attrName, item, groundContextPrefix, readOnlyProse);
          }
        }
      } else {
        emitObservation(
          "node_attr",
          [
            { kind: "nodeId", nodeId },
            { kind: "literal", value: attrName },
            { kind: "literal", value: serializeCanonicalJson(exposedAttributes[attrName]) }
          ],
          nodeId
        );
      }
    }

    for (const actionName of actions) {
      emitObservation(
        "offers_action",
        [
          { kind: "nodeId", nodeId },
          { kind: "literal", value: actionName }
        ],
        nodeId
      );
    }

    const frozenAttributes = Object.freeze(exposedAttributes);
    nodeSnapshots.set(nodeId, {
      nodeId,
      ...(parentId !== undefined ? { parentId } : {}),
      childIds: [...childIds],
      attributes: frozenAttributes,
      actions,
      secretAttributeNames
    });

    const structuralRecord: StructuralNodeRecord = {
      nodeId,
      ...(parentId !== undefined ? { parentId } : {}),
      childIds,
      exposedAttributes: frozenAttributes,
      actions
    };
    structuralRecords.push(structuralRecord);
    structuralRecordsById.set(nodeId, structuralRecord);
  }

  function emitOrderedSiblings(siblingIds: readonly string[]): void {
    for (let index = 0; index < siblingIds.length; index += 1) {
      const currentId = siblingIds[index]!;
      emitObservation(
        "child_index",
        [
          { kind: "nodeId", nodeId: currentId },
          { kind: "literal", value: String(index) }
        ],
        currentId
      );
      if (index > 0) {
        const previousId = siblingIds[index - 1]!;
        emitObservation(
          "next_sibling",
          [
            { kind: "nodeId", nodeId: previousId },
            { kind: "nodeId", nodeId: currentId }
          ],
          previousId
        );
      }
    }
  }

  if (rootNodeIds.length > 0) {
    emitOrderedSiblings(rootNodeIds);
  }
  for (const record of visibleRecords) {
    if (record.childIds.length > 0) {
      emitOrderedSiblings(record.childIds);
    }
  }

  emitGridStructure({
    rootNodeIds,
    visibleRecords: structuralRecords,
    recordsById: structuralRecordsById,
    emitObservation
  });

  emitRepeatingGroups({
    environment,
    rootNodeIds,
    visibleRecords: structuralRecords,
    recordsById: structuralRecordsById,
    emitObservation
  });

  const contextCopy: Record<string, string> = {};
  const rawContext = cleanView.context ?? {};
  for (const key of Object.keys(rawContext).sort(compareCodeUnits)) {
    const value = rawContext[key];
    if (value === undefined) continue;
    contextCopy[key] = value;
    emitObservation("view_context", [
      { kind: "literal", value: key },
      { kind: "literal", value }
    ]);
  }

  const observationsByPredicate = new Map<string, SymbolicObservation[]>();
  const observationsByNodeId = new Map<string, SymbolicObservation[]>();
  for (const observation of observations) {
    const byPred = observationsByPredicate.get(observation.predicate);
    if (byPred !== undefined) {
      byPred.push(observation);
    } else {
      observationsByPredicate.set(observation.predicate, [observation]);
    }

    if (observation.nodeId !== undefined) {
      const byNode = observationsByNodeId.get(observation.nodeId);
      if (byNode !== undefined) {
        byNode.push(observation);
      } else {
        observationsByNodeId.set(observation.nodeId, [observation]);
      }
    }
  }

  const stateSignature = computeStateSignature({
    environmentId: environment.id,
    settled: cleanView.settled,
    context: contextCopy,
    nodes: nodeSnapshots
  });
  const snapshotId = `snap_${String(stepIndex)}_${stateSignature.slice(4, 4 + SNAPSHOT_SIG_PREFIX_CHARS)}`;

  const privateRefLookup = new Map(nodeIdToRef);

  const baseState: WorkingMemoryState = {
    snapshotId,
    environmentId: environment.id,
    stepIndex,
    observedAtMs,
    settled: cleanView.settled,
    context: Object.freeze(contextCopy),
    nodes: nodeSnapshots,
    rootNodeIds: Object.freeze(rootNodeIds),
    observations: Object.freeze(observations),
    observationsByPredicate,
    observationsByNodeId,
    stateSignature,
    resolveRef: (nodeId: string) => privateRefLookup.get(nodeId)
  };

  if (previous === undefined && input.dataReturned === undefined) {
    attachNodeRefMap(baseState, privateRefLookup);
    return baseState;
  }

  const diffFromPrevious = computeViewStateDiff(previous, baseState, input.dataReturned, {
    recordedAtMs: observedAtMs
  });
  const stateWithDiff: WorkingMemoryState = {
    ...baseState,
    diffFromPrevious
  };
  attachNodeRefMap(stateWithDiff, privateRefLookup);
  return stateWithDiff;
}
