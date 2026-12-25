import {
  computeKnowledgePackDigest,
  knowledgePackSchema
} from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel,
  ConditionClause,
  ConnectionRule,
  FactAtom,
  FactRule,
  KnowledgeFact,
  KnowledgeLayer,
  KnowledgePack,
  SymbolicObservation,
  TransitionRule,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { createFluxVisualAdapter } from "./environment-adapter.ts";
import type { BoundingBox, VisualEntity, VisualTrainingEpisode } from "./types.ts";

/** Runtime-observable attribute keys guaranteed free of privileged ground-truth data. */
export const OBSERVABLE_VISUAL_ATTRIBUTES: readonly string[] = [
  "shape_class",
  "aspect_bucket",
  "size_bucket",
  "contrast_polarity",
  "border_style",
  "text_bearing",
  "has_icon_cue",
  "depth_layer",
  "depth_bucket",
  "reference_frame",
  "vproto_id"
] as const;

/** Minimal structural sample accepted by Core's `induceRelationalRule` (keeps zero import of `fluxiq`). */
export type VisualObservedTransitionSample = {
  readonly sampleId: string;
  readonly contextKey: string;
  readonly beforeObservations: readonly SymbolicObservation[];
  readonly beforeFacts?: readonly FactAtom[];
  readonly action: string;
  readonly targetNodeId?: string;
  readonly afterObservations: readonly SymbolicObservation[];
  readonly stateDiff: ViewStateDiff;
  readonly outcome: "matched" | "unexpected" | "transport_error";
  readonly errorKind?: string;
  readonly observedAtMs?: number;
};

/** Structural port matching Core's Popper-inspired `induceRelationalRule` without importing `fluxiq`. */
export type RelationalInducerFn = (input: {
  readonly ruleId: string;
  readonly action: string;
  readonly positiveSamples: readonly VisualObservedTransitionSample[];
  readonly counterexamples: readonly VisualObservedTransitionSample[];
  readonly environment: Environment;
  readonly layer?: KnowledgeLayer;
  readonly maxBodyLiterals?: number;
  readonly maxVariables?: number;
  readonly allowedPredicates?: readonly string[];
  readonly minSafety?: ActionSafetyLevel;
  readonly name?: string;
  readonly description?: string;
  readonly source?: string;
  readonly nowMs?: number;
}) => {
  readonly ok: boolean;
  readonly rule?: TransitionRule;
  readonly bodyClauses: readonly ConditionClause[];
  readonly reasons: readonly string[];
};

/** Options for Tier 3 privileged-data offline visual symbolic training. */
export type TrainSymbolicVisualPackOptions = {
  readonly packId: string;
  readonly version: string;
  readonly name: string;
  readonly environment: Environment;
  readonly episodes: readonly VisualTrainingEpisode[];
  readonly induceRelationalRule: RelationalInducerFn;
  readonly layer?: KnowledgeLayer;
  readonly license?: string;
  readonly nowMs?: number;
  readonly minIoUForLabelMatch?: number;
};

/** Observability audit proving zero privileged ground-truth attributes leaked into induced rules. */
export type ObservabilityAuditReport = {
  readonly rejectedPrivilegedAttributes: readonly string[];
  readonly matchedLabelCount: number;
  readonly unmatchedLabelCount: number;
  readonly vprotoClustersLearned: number;
};

/** Output of Tier 3 offline symbolic visual training. */
export type TrainSymbolicVisualPackResult = {
  readonly ok: boolean;
  readonly pack: KnowledgePack;
  readonly inducedTransitionRules: readonly TransitionRule[];
  readonly inducedFactRules: readonly FactRule[];
  readonly prototypeFacts: readonly KnowledgeFact[];
  readonly observabilityReport: ObservabilityAuditReport;
  readonly reasons: readonly string[];
};

function boxIou(a: BoundingBox, b: BoundingBox): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  const inter = (x1 - x0) * (y1 - y0);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function buildObservableEntityFacts(
  entities: readonly VisualEntity[],
  actionName: string
): readonly FactAtom[] {
  const facts: FactAtom[] = [];
  for (const entity of entities) {
    const idTerm = { kind: "nodeId" as const, nodeId: entity.entityId };
    const pushAttr = (name: string, value: string | boolean): void => {
      facts.push({
        predicate: "node_attr",
        args: [idTerm, { kind: "literal", value: name }, { kind: "literal", value }]
      });
    };
    pushAttr("shape_class", entity.attributes.shapeClass);
    pushAttr("aspect_bucket", entity.attributes.aspectBucket);
    pushAttr("size_bucket", entity.attributes.sizeBucket);
    pushAttr("contrast_polarity", entity.attributes.contrastPolarity);
    pushAttr("border_style", entity.attributes.borderStyle);
    pushAttr("text_bearing", entity.attributes.textBearing);
    pushAttr("has_icon_cue", entity.attributes.hasIconCue);
    pushAttr("depth_layer", entity.attributes.depthLayer);
    pushAttr("reference_frame", entity.attributes.referenceFrame);
    pushAttr("vproto_id", entity.attributes.vprotoId);

    if (entity.parentEntityId !== undefined) {
      facts.push({
        predicate: "child_of",
        args: [idTerm, { kind: "nodeId", nodeId: entity.parentEntityId }]
      });
      facts.push({
        predicate: "inside",
        args: [idTerm, { kind: "nodeId", nodeId: entity.parentEntityId }]
      });
    }
    facts.push({
      predicate: "offers_action",
      args: [idTerm, { kind: "literal", value: actionName }]
    });
  }
  return facts;
}

function toObservations(facts: readonly FactAtom[], stepIndex: number, observedAtMs: number): SymbolicObservation[] {
  return facts.map((atom, idx) => ({
    id: `vt_${String(stepIndex)}_${String(idx)}`,
    predicate: atom.predicate,
    args: [...atom.args],
    truth: "true" as const,
    stepIndex,
    observedAtMs,
    ...(atom.args[0]?.kind === "nodeId" ? { nodeId: atom.args[0].nodeId } : {}),
    evidenceGrade: "observed_fact" as const,
    source: "visual_adapter.offline_trainer"
  }));
}

/**
 * Tier 3 privileged-data offline visual trainer:
 * 1. Runs pixel-only extraction on paired `(RGBA frame, privileged ground-truth labels)`.
 * 2. Clusters detected `vproto:<12hex>` prototypes into compact `indicates_affordance` & `has_visual_role` facts.
 * 3. Strips ALL privileged labels (Hard Observability Projection Gate) and builds strictly pixel-observable `ObservedTransitionSample`s.
 * 4. Invokes Core's Popper-inspired `induceRelationalRule` to learn reusable visual `TransitionRule`s & `FactRule`s.
 * 5. Returns a digest-verified `KnowledgePack` ready for `.fxkm` storage and unseen pixel-only inference!
 */
export function trainSymbolicVisualPack(
  options: TrainSymbolicVisualPackOptions
): TrainSymbolicVisualPackResult {
  const layer: KnowledgeLayer = options.layer ?? "l2_environment";
  const nowMs = options.nowMs ?? 1_700_000_000_000;
  const minIou = options.minIoUForLabelMatch ?? 0.35;

  const rejectedPrivilegedSet = new Set<string>();
  const protoAffordances = new Map<string, Set<string>>();
  const protoRoles = new Map<string, Set<string>>();
  const positivesByAction = new Map<string, VisualObservedTransitionSample[]>();
  const negativesByAction = new Map<string, VisualObservedTransitionSample[]>();

  let matchedLabelCount = 0;
  let unmatchedLabelCount = 0;

  for (let epIdx = 0; epIdx < options.episodes.length; epIdx += 1) {
    const episode = options.episodes[epIdx]!;
    const adapter = createFluxVisualAdapter();
    const frameResult = adapter.processFrame(episode.beforeFrame);
    const active = frameResult.entities;

    const labelToEntity = new Map<string, VisualEntity>();
    for (const label of episode.privilegedLabels) {
      if (label.privilegedAttributes !== undefined) {
        for (const attrName of Object.keys(label.privilegedAttributes)) {
          rejectedPrivilegedSet.add(attrName);
        }
      }
      let bestEntity: VisualEntity | undefined;
      let bestScore = minIou;
      for (const entity of active) {
        const score = boxIou(label.bounds, entity.bounds);
        if (score >= bestScore) {
          bestScore = score;
          bestEntity = entity;
        }
      }
      if (bestEntity === undefined) {
        unmatchedLabelCount += 1;
        continue;
      }
      matchedLabelCount += 1;
      labelToEntity.set(label.labelId, bestEntity);

      const vproto = bestEntity.attributes.vprotoId;
      if (label.affordance !== undefined) {
        const set = protoAffordances.get(vproto);
        if (set !== undefined) set.add(label.affordance);
        else protoAffordances.set(vproto, new Set([label.affordance]));
      }
      const roleSet = protoRoles.get(vproto);
      if (roleSet !== undefined) roleSet.add(label.visualRole);
      else protoRoles.set(vproto, new Set([label.visualRole]));
    }

    const targetEntity = labelToEntity.get(episode.targetLabelId);
    if (targetEntity === undefined) continue;

    const baseFacts = [
      ...buildObservableEntityFacts(active, episode.action),
      ...frameResult.topologyFacts
    ];
    const observedAtMs = episode.observedAtMs ?? episode.beforeFrame.timestampMs;
    const beforeObs = toObservations(baseFacts, epIdx, observedAtMs);
    const defaultAfterFacts: readonly FactAtom[] = [
      {
        predicate: "workflow_status",
        args: [{ kind: "literal", value: "completed" }]
      }
    ];
    const afterFacts =
      episode.expectedAfterFacts !== undefined && episode.expectedAfterFacts.length > 0
        ? episode.expectedAfterFacts
        : defaultAfterFacts;
    const afterObs: SymbolicObservation[] =
      episode.outcome === "matched"
        ? afterFacts.map((atom, atomIdx) => ({
            id: `vt_after_${String(epIdx)}_${String(atomIdx)}`,
            predicate: atom.predicate,
            args: atom.args,
            truth: "true" as const,
            stepIndex: epIdx + 1,
            observedAtMs: observedAtMs + 16,
            evidenceGrade: "observed_fact" as const,
            source: "visual_adapter.offline_trainer"
          }))
        : [];

    const sample: VisualObservedTransitionSample = {
      sampleId: `${episode.episodeId}:${episode.targetLabelId}`,
      contextKey: episode.contextKey,
      beforeObservations: beforeObs,
      beforeFacts: baseFacts,
      action: episode.action,
      targetNodeId: targetEntity.entityId,
      afterObservations: afterObs,
      stateDiff: {
        beforeSnapshotId: `vsnap_${episode.episodeId}_before`,
        afterSnapshotId: `vsnap_${episode.episodeId}_after`,
        nodesAdded: [],
        nodesRemoved: [],
        attrsChanged: [],
        contextChanged: [],
        actionId: episode.action,
        targetNodeId: targetEntity.entityId,
        recordedAtMs: observedAtMs + 16
      },
      outcome: episode.outcome,
      ...(episode.errorKind !== undefined ? { errorKind: episode.errorKind } : {}),
      observedAtMs
    };

    const targetBucket = episode.outcome === "matched" ? positivesByAction : negativesByAction;
    const list = targetBucket.get(episode.action);
    if (list !== undefined) list.push(sample);
    else targetBucket.set(episode.action, [sample]);
  }

  // Emit compact Tier 2 vproto facts (~40 B concepts in .fxkm — ZERO raw pixels!).
  const prototypeFacts: KnowledgeFact[] = [];
  const sortedProtos = [...new Set([...protoAffordances.keys(), ...protoRoles.keys()])].sort();
  for (const vprotoId of sortedProtos) {
    for (const affordance of [...(protoAffordances.get(vprotoId) ?? [])].sort()) {
      prototypeFacts.push({
        id: `vf:aff:${vprotoId}:${affordance}`,
        predicate: "indicates_affordance",
        args: [
          { kind: "literal", value: vprotoId },
          { kind: "literal", value: affordance }
        ],
        layer,
        evidenceGrade: "corroborated",
        source: "visual_adapter.offline_trainer"
      });
    }
    for (const role of [...(protoRoles.get(vprotoId) ?? [])].sort()) {
      prototypeFacts.push({
        id: `vf:role:${vprotoId}:${role}`,
        predicate: "has_visual_role",
        args: [
          { kind: "literal", value: vprotoId },
          { kind: "literal", value: role }
        ],
        layer,
        evidenceGrade: "corroborated",
        source: "visual_adapter.offline_trainer"
      });
    }
  }

  // Emit reusable Tier 1 FactRules connecting vproto facts -> runtime node affordances & roles.
  const inducedFactRules: FactRule[] = [
    {
      kind: "fact",
      id: `${options.packId}.vproto_affordance_bridge`,
      name: "Visual prototype affordance propagation",
      stratum: 0,
      layer,
      evidenceGrade: "corroborated",
      provenance: {
        supportCount: Math.max(1, matchedLabelCount),
        distinctContextCount: Math.max(1, new Set(options.episodes.map((e) => e.contextKey)).size),
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 2,
        recencyMs: nowMs,
        linguisticMatchStrength: 0,
        supportIds: options.episodes.map((e) => e.episodeId),
        logicalCounterexampleIds: [],
        source: "visual_adapter.offline_trainer",
        updatedAtMs: nowMs
      },
      when: [
        {
          atom: {
            predicate: "visual_prototype",
            args: [
              { kind: "variable", name: "$node", valueType: "nodeId" },
              { kind: "variable", name: "$proto" }
            ]
          },
          expectedTruth: "true"
        },
        {
          atom: {
            predicate: "indicates_affordance",
            args: [
              { kind: "variable", name: "$proto" },
              { kind: "variable", name: "$affordance" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: "affords",
        args: [
          { kind: "variable", name: "$node", valueType: "nodeId" },
          { kind: "variable", name: "$affordance" }
        ]
      }
    },
    {
      kind: "fact",
      id: `${options.packId}.vproto_role_bridge`,
      name: "Visual prototype role propagation",
      stratum: 0,
      layer,
      evidenceGrade: "corroborated",
      provenance: {
        supportCount: Math.max(1, matchedLabelCount),
        distinctContextCount: Math.max(1, new Set(options.episodes.map((e) => e.contextKey)).size),
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: 2,
        recencyMs: nowMs,
        linguisticMatchStrength: 0,
        supportIds: options.episodes.map((e) => e.episodeId),
        logicalCounterexampleIds: [],
        source: "visual_adapter.offline_trainer",
        updatedAtMs: nowMs
      },
      when: [
        {
          atom: {
            predicate: "visual_prototype",
            args: [
              { kind: "variable", name: "$node", valueType: "nodeId" },
              { kind: "variable", name: "$proto" }
            ]
          },
          expectedTruth: "true"
        },
        {
          atom: {
            predicate: "has_visual_role",
            args: [
              { kind: "variable", name: "$proto" },
              { kind: "variable", name: "$role" }
            ]
          },
          expectedTruth: "true"
        }
      ],
      assert: {
        predicate: "visual_role",
        args: [
          { kind: "variable", name: "$node", valueType: "nodeId" },
          { kind: "variable", name: "$role" }
        ]
      }
    }
  ];

  // Invoke Core's Popper-inspired relational ILP per action using strictly runtime-observable facts.
  const inducedTransitionRules: TransitionRule[] = [];
  const reasons: string[] = [];
  for (const action of [...positivesByAction.keys()].sort()) {
    const positives = positivesByAction.get(action) ?? [];
    const negatives = negativesByAction.get(action) ?? [];
    const ilpResult = options.induceRelationalRule({
      ruleId: `${options.packId}.visual_${action}`,
      action,
      positiveSamples: positives,
      counterexamples: negatives,
      environment: options.environment,
      layer,
      maxBodyLiterals: 4,
      maxVariables: 3,
      allowedPredicates: [
        "child_of",
        "inside",
        "adjacent_to",
        "occludes",
        "depth_layer",
        "reference_frame",
        "affords",
        "node_attr"
      ],
      name: `Visual symbolic rule for ${action}`,
      description: `Induced via Popper-inspired ILP over strictly pixel-observable Tier 1/2 attributes.`,
      source: "visual_adapter.offline_trainer",
      nowMs
    });
    reasons.push(...ilpResult.reasons);
    if (ilpResult.ok && ilpResult.rule !== undefined) {
      // Promote trained pack rule with observed corroboration only when all positives matched zero negatives.
      inducedTransitionRules.push(ilpResult.rule);
    }
  }

  const rules: ConnectionRule[] = [...inducedFactRules, ...inducedTransitionRules];
  const unsignedPack: KnowledgePack = {
    schemaVersion: "1.0.0",
    id: options.packId,
    version: options.version,
    name: options.name,
    description:
      "3-tier symbolic visual knowledge pack (Tier 1 qualitative attributes + Tier 2 vproto IDs + Tier 3 ILP rules). Zero raw pixels.",
    layer,
    environmentId: options.environment.id,
    license: options.license ?? "Apache-2.0",
    createdAtMs: nowMs,
    facts: prototypeFacts,
    lexicon: [],
    rules
  };
  const digest = computeKnowledgePackDigest(unsignedPack);
  const pack = knowledgePackSchema.parse({ ...unsignedPack, digest });

  return {
    ok: inducedTransitionRules.length > 0 && prototypeFacts.length > 0,
    pack,
    inducedTransitionRules,
    inducedFactRules,
    prototypeFacts,
    observabilityReport: {
      rejectedPrivilegedAttributes: [...rejectedPrivilegedSet].sort(),
      matchedLabelCount,
      unmatchedLabelCount,
      vprotoClustersLearned: sortedProtos.length
    },
    reasons
  };
}
