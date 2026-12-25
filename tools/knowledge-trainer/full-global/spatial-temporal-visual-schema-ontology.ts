import {
  conceptLexiconEntrySchema,
  DEPTH_BUCKETS,
  DISTANCE_BUCKETS,
  knowledgeFactSchema,
  METRIC_TRENDS,
  NODE_AGENCY_KINDS,
  QUALITATIVE_DIRECTIONS,
  REFERENCE_FRAME_KINDS
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  KnowledgeFact,
  KnowledgeLayer,
  LexiconPartOfSpeech,
  Polarity
} from "../../../packages/contracts/src/connections.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon
} from "../dataset-assembly/index.ts";
import { filterCyclicIsAFacts } from "./is-a-cycle-filter.ts";

export const SPATIAL_TEMPORAL_VISUAL_SOURCE = "fluxiq-spatial-temporal-visual-ontology" as const;
export const SPATIAL_TEMPORAL_VISUAL_LICENSE = "Apache-2.0" as const;

type BinaryFactTuple = readonly [predicate: string, subject: string, object: string];
type LexiconTuple = readonly [
  concept: string,
  polarity: Polarity,
  pos: LexiconPartOfSpeech,
  surfaceForms: readonly string[],
  synonyms?: readonly string[]
];

const ALLEN_INTERVAL_RELATIONS: readonly string[] = [
  "allen_before",
  "allen_after",
  "allen_meets",
  "allen_met_by",
  "allen_overlaps",
  "allen_overlapped_by",
  "allen_starts",
  "allen_started_by",
  "allen_during",
  "allen_contains",
  "allen_finishes",
  "allen_finished_by",
  "allen_equal"
];

const ALLEN_INVERSE_PAIRS: readonly (readonly [string, string])[] = [
  ["allen_before", "allen_after"],
  ["allen_meets", "allen_met_by"],
  ["allen_overlaps", "allen_overlapped_by"],
  ["allen_starts", "allen_started_by"],
  ["allen_during", "allen_contains"],
  ["allen_finishes", "allen_finished_by"]
];

const IS_A_TAXONOMY: readonly (readonly [string, string])[] = [
  // Top-level branches
  ["spatial_concept", "abstract_schema_concept"],
  ["temporal_concept", "abstract_schema_concept"],
  ["visual_schema_concept", "abstract_schema_concept"],

  // Spatial relations, depth, frames, agency & motion
  ["spatial_relation", "spatial_concept"],
  ["topological_relation", "spatial_relation"],
  ["qualitative_direction", "spatial_relation"],
  ["occlusion_relation", "spatial_relation"],
  ["depth_bucket", "spatial_concept"],
  ["distance_bucket", "spatial_concept"],
  ["reference_frame_kind", "spatial_concept"],
  ["node_agency_kind", "spatial_concept"],
  ["motion_state", "spatial_concept"],
  ["metric_trend", "temporal_concept"],

  ["contains", "topological_relation"],
  ["inside", "topological_relation"],
  ["adjacent_to", "topological_relation"],
  ["aligned_with", "topological_relation"],
  ["overlaps", "topological_relation"],
  ["touches", "topological_relation"],
  ["disconnected_from", "topological_relation"],
  ["occludes", "occlusion_relation"],
  ["fully_visible", "occlusion_relation"],
  ["partial_visibility", "occlusion_relation"],
  ["shared_reference_frame", "spatial_concept"],
  ["frame_mismatch", "spatial_concept"],
  ["depth_closer", "spatial_concept"],
  ["depth_farther", "spatial_concept"],
  ["spatial_comparison", "spatial_concept"],
  ["bounding_extent", "spatial_concept"],
  ["distance_decreasing", "spatial_concept"],
  ["distance_increasing", "spatial_concept"],
  ["zero_displacement", "spatial_concept"],
  ["moving", "motion_state"],
  ["stationary", "motion_state"],
  ["approaching", "moving"],
  ["receding", "moving"],
  ["converging_to", "approaching"],
  ["stalled", "stationary"],
  ["tracking_target", "motion_state"],
  ["progress_halted", "spatial_concept"],

  // Temporal & calendar concepts + Allen interval relations
  ["temporal_measure", "temporal_concept"],
  ["temporal_structure", "temporal_concept"],
  ["instant", "temporal_concept"],
  ["interval", "temporal_structure"],
  ["duration", "temporal_measure"],
  ["elapsed_time", "temporal_measure"],
  ["remaining_time", "temporal_measure"],
  ["deadline", "instant"],
  ["expiry", "instant"],
  ["recurrence", "temporal_structure"],
  ["schedule", "temporal_structure"],
  ["time_window", "interval"],
  ["calendar_day", "interval"],
  ["business_day", "calendar_day"],
  ["weekend_day", "calendar_day"],
  ["holiday_day", "calendar_day"],
  ["timezone", "temporal_concept"],
  ["utc_offset", "temporal_concept"],
  ["deadline_status", "temporal_concept"],
  ["overdue", "deadline_status"],
  ["on_time", "deadline_status"],
  ["deadline_passed", "temporal_concept"],
  ["expiry_passed", "temporal_concept"],
  ["business_day_calculation", "temporal_concept"],
  ["deadline_check", "temporal_concept"],
  ["start_instant", "instant"],
  ["end_instant", "instant"],
  ["allen_interval_relation", "temporal_concept"],

  // Neutral structural-visual affordance schemas (zero pixel/DOM/browser vocabulary)
  ["structural_region", "visual_schema_concept"],
  ["affordance_schema", "visual_schema_concept"],
  ["bounded_region", "structural_region"],
  ["aligned_grid", "structural_region"],
  ["grouped_collection", "structural_region"],
  ["repeated_item", "structural_region"],
  ["container_region", "structural_region"],
  ["foreground_overlay", "structural_region"],
  ["background_layer", "structural_region"],
  ["text_bearing_region", "structural_region"],
  ["numeric_readout_region", "text_bearing_region"],
  ["label_caption_region", "text_bearing_region"],
  ["alert_banner_region", "text_bearing_region"],
  ["separator_divider", "structural_region"],

  ["interactive_affordance", "affordance_schema"],
  ["passive_decoration", "affordance_schema"],
  ["disabled_affordance", "affordance_schema"],
  ["state_indicator_schema", "affordance_schema"],
  ["primary_action_affordance", "interactive_affordance"],
  ["secondary_action_affordance", "interactive_affordance"],
  ["high_contrast_cta", "primary_action_affordance"],
  ["icon_control", "interactive_affordance"],
  ["directional_arrow_affordance", "interactive_affordance"],
  ["muted_disabled", "disabled_affordance"],
  ["progress_indicator", "state_indicator_schema"],
  ["focus_ring", "state_indicator_schema"],
  ["status_badge", "state_indicator_schema"],
  ["selected_indicator", "state_indicator_schema"]
];

const MUTUALLY_DISJOINT_GROUPS: readonly (readonly string[])[] = [
  [...DEPTH_BUCKETS],
  [...REFERENCE_FRAME_KINDS],
  [...NODE_AGENCY_KINDS],
  ["above", "below"],
  ["left", "right"],
  ["forward", "backward"],
  ["contains", "disconnected_from"],
  ["inside", "disconnected_from"],
  ["touches", "disconnected_from"],
  ["overlaps", "disconnected_from"],
  ["occludes", "fully_visible"],
  ["depth_closer", "depth_farther"],
  ["moving", "stationary"],
  ["approaching", "receding", "stalled"],
  ["increasing", "decreasing", "stable"],
  ["instant", "interval"],
  ["business_day", "weekend_day"],
  ["business_day", "holiday_day"],
  ["overdue", "on_time"],
  [...ALLEN_INTERVAL_RELATIONS],
  ["interactive_affordance", "passive_decoration"],
  ["interactive_affordance", "disabled_affordance"],
  ["high_contrast_cta", "muted_disabled"],
  ["foreground_overlay", "background_layer"],
  ["primary_action_affordance", "secondary_action_affordance"],
  ["focus_ring", "muted_disabled"]
];

const RELATIONAL_FACTS: readonly BinaryFactTuple[] = [
  // Spatial inverses & opposites
  ["inverse_of", "contains", "inside"],
  ["inverse_of", "inside", "contains"],
  ["inverse_of", "above", "below"],
  ["inverse_of", "below", "above"],
  ["inverse_of", "left", "right"],
  ["inverse_of", "right", "left"],
  ["inverse_of", "forward", "backward"],
  ["inverse_of", "backward", "forward"],
  ["opposite_of", "above", "below"],
  ["opposite_of", "left", "right"],
  ["opposite_of", "forward", "backward"],
  ["opposite_of", "approaching", "receding"],
  ["opposite_of", "moving", "stationary"],
  ["opposite_of", "increasing", "decreasing"],
  ["opposite_of", "depth_closer", "depth_farther"],
  ["opposite_of", "occludes", "fully_visible"],
  ["opposite_of", "high_contrast_cta", "muted_disabled"],
  ["opposite_of", "foreground_overlay", "background_layer"],
  ["opposite_of", "interactive_affordance", "passive_decoration"],
  ["opposite_of", "overdue", "on_time"],

  // Depth & distance ordering (precedes)
  ["precedes", "contact", "near"],
  ["precedes", "near", "mid"],
  ["precedes", "mid", "far"],
  ["precedes", "far", "background"],
  ["precedes", "contact", "adjacent"],
  ["precedes", "adjacent", "near"],
  ["precedes", "start_instant", "end_instant"],
  ["precedes", "on_time", "overdue"],

  // Spatial causal / prerequisite / prevention links
  ["requires", "occludes", "depth_closer"],
  ["requires", "aligned_with", "shared_reference_frame"],
  ["requires", "contains", "bounding_extent"],
  ["requires", "spatial_comparison", "shared_reference_frame"],
  ["causes", "occludes", "partial_visibility"],
  ["causes", "approaching", "distance_decreasing"],
  ["causes", "receding", "distance_increasing"],
  ["causes", "converging_to", "distance_decreasing"],
  ["causes", "stalled", "zero_displacement"],
  ["causes", "stalled", "progress_halted"],
  ["enables", "converging_to", "contact"],
  ["prevents", "frame_mismatch", "spatial_comparison"],
  ["prevents", "occludes", "fully_visible"],

  // Temporal mereology & links
  ["part_of", "start_instant", "interval"],
  ["part_of", "end_instant", "interval"],
  ["part_of", "duration", "interval"],
  ["part_of", "calendar_day", "schedule"],
  ["part_of", "business_day", "schedule"],
  ["part_of", "utc_offset", "timezone"],
  ["causes", "deadline_passed", "overdue"],
  ["causes", "expiry_passed", "expired"],
  ["requires", "business_day_calculation", "timezone"],
  ["requires", "deadline_check", "interval"],
  ["requires", "recurrence", "duration"],

  // Neutral structural-visual affordance mereology & semantics
  ["part_of", "repeated_item", "aligned_grid"],
  ["part_of", "repeated_item", "grouped_collection"],
  ["part_of", "aligned_grid", "container_region"],
  ["part_of", "focus_ring", "interactive_affordance"],
  ["part_of", "status_badge", "bounded_region"],
  ["part_of", "label_caption_region", "bounded_region"],
  ["part_of", "numeric_readout_region", "bounded_region"],
  ["requires", "aligned_grid", "aligned_with"],
  ["requires", "foreground_overlay", "depth_closer"],
  ["requires", "text_bearing_region", "bounded_region"],
  ["requires", "status_badge", "bounded_region"],
  ["requires", "icon_control", "bounded_region"],
  ["requires", "high_contrast_cta", "bounded_region"],
  ["causes", "foreground_overlay", "occludes"],
  ["causes", "progress_indicator", "pending"],
  ["enables", "high_contrast_cta", "interactive_affordance"],
  ["enables", "icon_control", "interactive_affordance"],
  ["enables", "focus_ring", "selected_indicator"],
  ["prevents", "muted_disabled", "action_execution"],
  ["prevents", "foreground_overlay", "background_interaction"]
];

const LEXICON_SPECS: readonly LexiconTuple[] = [
  // Qualitative spatial & topological relations
  ["contains", "neutral", "verb", ["contains", "encloses", "surrounds"]],
  ["inside", "neutral", "adjective", ["inside", "contained within", "enclosed by"]],
  ["adjacent_to", "neutral", "phrase", ["adjacent to", "next to", "neighboring"]],
  ["aligned_with", "neutral", "phrase", ["aligned with", "coaligned", "in alignment"]],
  ["occludes", "neutral", "verb", ["occludes", "obscures", "blocks view of"]],
  ["overlaps", "neutral", "verb", ["overlaps", "intersects spatially"]],
  ["touches", "neutral", "verb", ["touches", "in contact with"]],
  ["disconnected_from", "neutral", "phrase", ["disconnected from", "spatially separate"]],
  ["above", "neutral", "adjective", ["above", "positioned above"]],
  ["below", "neutral", "adjective", ["below", "positioned below"]],
  ["left", "neutral", "adjective", ["left side", "to the left"]],
  ["right", "neutral", "adjective", ["right side", "to the right"]],
  ["forward", "neutral", "adjective", ["forward direction", "ahead"]],
  ["backward", "neutral", "adjective", ["backward direction", "behind"]],
  ["aligned", "neutral", "adjective", ["aligned", "evenly lined up"]],

  // Depth & distance buckets
  ["depth_bucket", "neutral", "phrase", ["depth bucket", "depth stratum"]],
  ["distance_bucket", "neutral", "phrase", ["distance bucket", "separation tier"]],
  ["contact", "neutral", "noun", ["contact", "zero separation"]],
  ["adjacent", "neutral", "adjective", ["adjacent", "immediately beside"]],
  ["near", "neutral", "adjective", ["near", "close range"]],
  ["mid", "neutral", "phrase", ["mid range", "medium distance"]],
  ["far", "neutral", "adjective", ["far", "distant range"]],
  ["background", "neutral", "noun", ["background", "back layer"]],

  // Reference frames & node agency
  ["observer_relative", "neutral", "phrase", ["observer relative", "egocentric frame"]],
  ["world_stationary", "neutral", "phrase", ["world stationary", "fixed world frame"]],
  ["attached_to_node", "neutral", "phrase", ["attached to node", "anchored to target"]],
  ["independently_moving", "neutral", "phrase", ["independently moving", "dynamic frame"]],
  ["passive_indicator", "neutral", "phrase", ["passive indicator", "read only indicator"]],
  ["interactive_control", "neutral", "phrase", ["interactive control", "actionable control"]],
  ["container", "neutral", "noun", ["container", "grouping container"]],
  ["dynamic_agent", "neutral", "phrase", ["dynamic agent", "autonomous entity"]],

  // Motion & metric trends
  ["approaching", "neutral", "adjective", ["approaching", "closing distance"]],
  ["receding", "neutral", "adjective", ["receding", "moving away"]],
  ["converging_to", "positive", "phrase", ["converging to", "homing toward"]],
  ["stalled", "negative", "adjective", ["stalled", "no movement progress"]],
  ["increasing", "neutral", "adjective", ["increasing", "trending upward"]],
  ["decreasing", "neutral", "adjective", ["decreasing", "trending downward"]],
  ["stable", "neutral", "adjective", ["stable", "steady trend"]],
  ["oscillating", "neutral", "adjective", ["oscillating", "fluctuating"]],

  // Temporal & calendar concepts
  ["interval", "neutral", "noun", ["time interval", "interval"]],
  ["instant", "neutral", "noun", ["time instant", "timestamp instant"]],
  ["duration", "neutral", "noun", ["duration", "elapsed span"]],
  ["deadline", "neutral", "noun", ["deadline", "due instant"]],
  ["expiry", "neutral", "noun", ["expiry", "expiration instant"]],
  ["recurrence", "neutral", "noun", ["recurrence", "repeating schedule"]],
  ["business_day", "neutral", "phrase", ["business day", "working day"]],
  ["calendar_day", "neutral", "phrase", ["calendar day", "full day"]],
  ["weekend_day", "neutral", "phrase", ["weekend day", "non working weekend"]],
  ["holiday_day", "neutral", "phrase", ["holiday day", "observed holiday"]],
  ["timezone", "neutral", "noun", ["timezone", "time zone"]],
  ["utc_offset", "neutral", "phrase", ["utc offset", "zone offset"]],
  ["overdue", "negative", "adjective", ["overdue", "past deadline"]],
  ["on_time", "positive", "phrase", ["on time", "within deadline"]],

  // Allen interval relations
  ["allen_before", "neutral", "phrase", ["strictly before", "precedes interval"]],
  ["allen_after", "neutral", "phrase", ["strictly after", "follows interval"]],
  ["allen_meets", "neutral", "phrase", ["meets interval", "ends when starts"]],
  ["allen_met_by", "neutral", "phrase", ["met by interval", "starts when ends"]],
  ["allen_overlaps", "neutral", "phrase", ["overlaps interval", "partially overlaps"]],
  ["allen_overlapped_by", "neutral", "phrase", ["overlapped by interval"]],
  ["allen_starts", "neutral", "phrase", ["starts with interval", "shared start"]],
  ["allen_started_by", "neutral", "phrase", ["started by interval"]],
  ["allen_during", "neutral", "phrase", ["during interval", "strictly inside interval"]],
  ["allen_contains", "neutral", "phrase", ["contains interval", "spans interval"]],
  ["allen_finishes", "neutral", "phrase", ["finishes with interval", "shared end"]],
  ["allen_finished_by", "neutral", "phrase", ["finished by interval"]],
  ["allen_equal", "neutral", "phrase", ["equal interval", "identical interval"]],

  // Neutral structural-visual affordance schemas
  ["bounded_region", "neutral", "phrase", ["bounded region", "enclosed structural region"]],
  ["aligned_grid", "neutral", "phrase", ["aligned grid", "regular matrix layout"]],
  ["foreground_overlay", "neutral", "phrase", ["foreground overlay", "front blocking layer"]],
  ["background_layer", "neutral", "phrase", ["background layer", "rear structural layer"]],
  ["high_contrast_cta", "positive", "phrase", ["high contrast call to action", "prominent action affordance"]],
  ["muted_disabled", "negative", "phrase", ["muted disabled", "low contrast disabled affordance"]],
  ["progress_indicator", "neutral", "phrase", ["progress indicator", "completion bar", "activity indicator"]],
  ["icon_control", "neutral", "phrase", ["icon control", "compact symbol control"]],
  ["focus_ring", "neutral", "phrase", ["focus ring", "active selection outline"]],
  ["text_bearing_region", "neutral", "phrase", ["text bearing region", "labeled structural region"]],
  ["numeric_readout_region", "neutral", "phrase", ["numeric readout region", "quantitative readout"]],
  ["label_caption_region", "neutral", "phrase", ["label caption region", "descriptor region"]],
  ["alert_banner_region", "negative", "phrase", ["alert banner region", "notice strip"]],
  ["status_badge", "neutral", "phrase", ["status badge", "compact status marker"]],
  ["selected_indicator", "positive", "phrase", ["selected indicator", "active marker"]],
  ["separator_divider", "neutral", "phrase", ["separator divider", "structural boundary line"]],
  ["grouped_collection", "neutral", "phrase", ["grouped collection", "clustered item region"]],
  ["repeated_item", "neutral", "phrase", ["repeated item", "uniform collection entry"]],
  ["interactive_affordance", "positive", "phrase", ["interactive affordance", "actionable affordance"]],
  ["passive_decoration", "neutral", "phrase", ["passive decoration", "non interactive ornament"]]
];

export type SpatialTemporalVisualOntologyOptions = {
  readonly layer?: KnowledgeLayer;
};

export type SpatialTemporalVisualOntologyStats = {
  readonly conceptCount: number;
  readonly factCount: number;
  readonly allenRelationCount: number;
  readonly depthBucketCount: number;
  readonly referenceFrameCount: number;
  readonly nodeAgencyCount: number;
  readonly disjointFacts: number;
  readonly lexiconEntries: number;
};

export type SpatialTemporalVisualOntologyResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: SpatialTemporalVisualOntologyStats;
};

/** Single-word surface forms stay conservatively capped at `<= 0.75` to curb polysemy collisions. */
function lexiconMatchWeight(forms: readonly string[]): number {
  return forms.some((form) => !form.trim().includes(" ")) ? 0.75 : 0.95;
}

/**
 * Deterministically builds the strictly permissive (`Apache-2.0`) domain-neutral L1
 * Spatial, Temporal & Neutral Structural-Visual Affordance ontology aligned with
 * `packages/contracts/src/connections/{spatial,temporal}` and `FluxVisualAdapter`.
 */
export function buildSpatialTemporalVisualSchemaOntology(
  options: SpatialTemporalVisualOntologyOptions = {}
): SpatialTemporalVisualOntologyResult {
  const layer = options.layer ?? "l1_global";
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactIds = new Set<string>();
  const concepts = new Set<string>();

  const pushFact = (id: string, predicate: string, subject: string, object: string): void => {
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    concepts.add(subject);
    concepts.add(object);
    rawFacts.push(
      knowledgeFactSchema.parse({
        id,
        predicate,
        args: [
          { kind: "literal", value: subject },
          { kind: "literal", value: object }
        ],
        layer,
        evidenceGrade: "promoted",
        source: SPATIAL_TEMPORAL_VISUAL_SOURCE,
        license: SPATIAL_TEMPORAL_VISUAL_LICENSE
      })
    );
  };

  for (const [child, parent] of IS_A_TAXONOMY) {
    pushFact(`l1.stv.is_a.${child}.${parent}`, "is_a", child, parent);
  }
  for (const direction of QUALITATIVE_DIRECTIONS) {
    pushFact(`l1.stv.is_a.${direction}.qualitative_direction`, "is_a", direction, "qualitative_direction");
  }
  for (const bucket of DEPTH_BUCKETS) {
    pushFact(`l1.stv.is_a.${bucket}.depth_bucket`, "is_a", bucket, "depth_bucket");
  }
  for (const bucket of DISTANCE_BUCKETS) {
    pushFact(`l1.stv.is_a.${bucket}.distance_bucket`, "is_a", bucket, "distance_bucket");
  }
  for (const frameKind of REFERENCE_FRAME_KINDS) {
    pushFact(`l1.stv.is_a.${frameKind}.reference_frame_kind`, "is_a", frameKind, "reference_frame_kind");
  }
  for (const agencyKind of NODE_AGENCY_KINDS) {
    pushFact(`l1.stv.is_a.${agencyKind}.node_agency_kind`, "is_a", agencyKind, "node_agency_kind");
  }
  for (const trend of METRIC_TRENDS) {
    pushFact(`l1.stv.is_a.${trend}.metric_trend`, "is_a", trend, "metric_trend");
  }
  for (const rel of ALLEN_INTERVAL_RELATIONS) {
    pushFact(`l1.stv.is_a.${rel}.allen_interval_relation`, "is_a", rel, "allen_interval_relation");
  }
  for (const [left, right] of ALLEN_INVERSE_PAIRS) {
    pushFact(`l1.stv.inverse_of.${left}.${right}`, "inverse_of", left, right);
    pushFact(`l1.stv.inverse_of.${right}.${left}`, "inverse_of", right, left);
    pushFact(`l1.stv.opposite_of.${left}.${right}`, "opposite_of", left, right);
  }

  let disjointFacts = 0;
  for (const group of MUTUALLY_DISJOINT_GROUPS) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i];
        const right = group[j];
        if (left === undefined || right === undefined) continue;
        const id = `l1.stv.disjoint_with.${left}.${right}`;
        if (!seenFactIds.has(id)) {
          pushFact(id, "disjoint_with", left, right);
          disjointFacts += 1;
        }
      }
    }
  }

  for (const [predicate, subject, object] of RELATIONAL_FACTS) {
    pushFact(`l1.stv.${predicate}.${subject}.${object}`, predicate, subject, object);
  }

  for (const [concept, polarity, partOfSpeech, surfaceForms, synonyms] of LEXICON_SPECS) {
    const cleanSurfaceForms = surfaceForms.filter((form) => form.trim().length >= 2);
    const cleanSynonyms = synonyms !== undefined ? synonyms.filter((form) => form.trim().length >= 2) : [];
    if (cleanSurfaceForms.length === 0) continue;
    const allForms = [...cleanSurfaceForms, ...cleanSynonyms];

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.stv.lex.${concept}`,
        concept,
        surfaceForms: [...cleanSurfaceForms],
        polarity,
        partOfSpeech,
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: lexiconMatchWeight(allForms),
        ...(cleanSynonyms.length > 0 ? { synonyms: [...cleanSynonyms] } : {}),
        source: SPATIAL_TEMPORAL_VISUAL_SOURCE,
        license: SPATIAL_TEMPORAL_VISUAL_LICENSE
      })
    );
  }

  const neutralFacts = filterDomainNeutralFacts(rawFacts);
  const acyclicFacts = filterCyclicIsAFacts(neutralFacts.kept);
  const neutralLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: acyclicFacts.keptFacts,
    lexicon: neutralLexicon.kept,
    stats: {
      conceptCount: concepts.size,
      factCount: acyclicFacts.keptFacts.length,
      allenRelationCount: ALLEN_INTERVAL_RELATIONS.length,
      depthBucketCount: DEPTH_BUCKETS.length,
      referenceFrameCount: REFERENCE_FRAME_KINDS.length,
      nodeAgencyCount: NODE_AGENCY_KINDS.length,
      disjointFacts,
      lexiconEntries: neutralLexicon.kept.length
    }
  };
}
