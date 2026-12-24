import type {
  EvidenceGrade,
  InspectorDimensionDescriptor,
  InspectorEdgeKind,
  InspectorGraphNode,
  InspectorNodeKind,
  KnowledgeLayer
} from "fluxiq/connections/inspector";
import type { DimensionOption, LegendSwatch } from "./types";

export const LAYER_ORDER: readonly KnowledgeLayer[] = [
  "l1_global",
  "l2_environment",
  "l2_5_workspace",
  "l3_task"
];

export const NODE_KIND_ORDER: readonly InspectorNodeKind[] = [
  "concept",
  "fact",
  "lexicon",
  "fact_rule",
  "transition_rule",
  "method_rule"
];

export const EVIDENCE_GRADE_ORDER: readonly EvidenceGrade[] = [
  "refuted",
  "needs_refinement",
  "linguistic_hypothesis",
  "hypothesis",
  "corroborated",
  "validated",
  "promoted",
  "observed_fact"
];

export const EDGE_KIND_ORDER: readonly InspectorEdgeKind[] = [
  "is_a",
  "depends_on",
  "asserts",
  "grounds_concept",
  "decomposes_into",
  "derived_from",
  "part_of",
  "contains",
  "indicates",
  "negates",
  "has_property",
  "refines",
  "conflicts_with",
  "shadows"
];

const CATEGORICAL_COLOR_TOKENS: readonly string[] = [
  "var(--accent)",
  "var(--success)",
  "var(--warning)",
  "var(--danger)",
  "var(--text-soft)",
  "var(--muted)",
  "color-mix(in srgb, var(--accent) 65%, var(--success))",
  "color-mix(in srgb, var(--danger) 55%, var(--accent))"
];

const KIND_COLOR_MAP: Readonly<Record<InspectorNodeKind, string>> = {
  concept: "var(--accent)",
  fact: "var(--text-soft)",
  lexicon: "var(--muted)",
  fact_rule: "var(--success)",
  transition_rule: "var(--warning)",
  method_rule: "color-mix(in srgb, var(--accent) 65%, var(--success))"
};

const LAYER_COLOR_MAP: Readonly<Record<KnowledgeLayer, string>> = {
  l1_global: "var(--text-soft)",
  l2_environment: "var(--accent)",
  l2_5_workspace: "var(--success)",
  l3_task: "var(--warning)"
};

const GRADE_COLOR_MAP: Readonly<Record<EvidenceGrade, string>> = {
  observed_fact: "var(--success)",
  promoted: "var(--accent)",
  validated: "var(--success)",
  corroborated: "var(--text-soft)",
  hypothesis: "var(--muted)",
  linguistic_hypothesis: "var(--muted)",
  needs_refinement: "var(--warning)",
  refuted: "var(--danger)"
};

export const BUILTIN_DIMENSION_OPTIONS: readonly DimensionOption[] = [
  { key: "layer", label: "Knowledge Layer", valueType: "categorical", categories: LAYER_ORDER },
  { key: "kind", label: "Item Kind", valueType: "categorical", categories: NODE_KIND_ORDER },
  { key: "evidenceGrade", label: "Evidence Grade", valueType: "categorical", categories: EVIDENCE_GRADE_ORDER },
  { key: "degree", label: "Connection Degree", valueType: "numeric" },
  { key: "stratum", label: "Stratum", valueType: "numeric" },
  { key: "supportCount", label: "Support Count", valueType: "numeric" },
  { key: "distinctContextCount", label: "Distinct Contexts", valueType: "numeric" },
  { key: "specificity", label: "Specificity", valueType: "numeric" },
  { key: "logicalCounterexampleCount", label: "Logical Counterexamples", valueType: "numeric" }
];

export function buildAvailableDimensions(
  descriptors: readonly InspectorDimensionDescriptor[]
): readonly DimensionOption[] {
  const byKey = new Map<string, DimensionOption>();
  for (const option of BUILTIN_DIMENSION_OPTIONS) {
    byKey.set(option.key, option);
  }
  for (const descriptor of descriptors) {
    if (byKey.has(descriptor.key)) continue;
    if (descriptor.valueType === "categorical") {
      byKey.set(descriptor.key, {
        key: descriptor.key,
        label: descriptor.label,
        valueType: "categorical",
        ...(descriptor.categories !== undefined ? { categories: descriptor.categories } : {})
      });
    } else if (descriptor.valueType === "numeric" || descriptor.valueType === "timestamp_ms") {
      byKey.set(descriptor.key, {
        key: descriptor.key,
        label: descriptor.label,
        valueType: "numeric"
      });
    }
  }
  return [...byKey.values()];
}

export function readRawDimensionValue(
  node: InspectorGraphNode,
  key: string
): string | number | boolean | undefined {
  if (key === "kind") return node.kind;
  if (key === "layer") return node.layer;
  if (key === "evidenceGrade") return node.evidenceGrade;
  return node.dimensions[key];
}

export function formatDimensionValueLabel(
  value: string | number | boolean | undefined
): string {
  if (value === undefined) return "n/a";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  return value;
}

export function resolveDimensionCategories(
  nodes: readonly InspectorGraphNode[],
  option: DimensionOption
): readonly string[] {
  if (option.categories !== undefined && option.categories.length > 0) {
    return option.categories;
  }
  const seen = new Set<string>();
  for (const node of nodes) {
    const raw = readRawDimensionValue(node, option.key);
    seen.add(raw === undefined ? "n/a" : String(raw));
  }
  return [...seen].sort();
}

export type NumericExtent = {
  readonly low: number;
  readonly high: number;
};

export function computeNumericRange(
  nodes: readonly InspectorGraphNode[],
  key: string
): NumericExtent {
  let low: number | undefined;
  let high: number | undefined;
  for (const node of nodes) {
    const raw = readRawDimensionValue(node, key);
    if (typeof raw === "number" && Number.isFinite(raw)) {
      if (low === undefined || raw < low) low = raw;
      if (high === undefined || raw > high) high = raw;
    }
  }
  if (low === undefined || high === undefined) {
    return { low: 0, high: 1 };
  }
  if (low === high) {
    return { low: low === 0 ? 0 : low - 1, high: high + 1 };
  }
  return { low, high };
}

export function normalizeDimensionValue(
  node: InspectorGraphNode,
  option: DimensionOption,
  categories: readonly string[],
  numericRange: NumericExtent
): number {
  const raw = readRawDimensionValue(node, option.key);
  if (option.valueType === "categorical") {
    const label = raw === undefined ? "n/a" : String(raw);
    const index = categories.indexOf(label);
    if (index < 0 || categories.length <= 1) return 0.5;
    return index / (categories.length - 1);
  }
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return 0;
  }
  const span = numericRange.high - numericRange.low;
  if (span <= 0) return 0.5;
  return (raw - numericRange.low) / span;
}

export function resolveNodeColor(
  node: InspectorGraphNode,
  colorOption: DimensionOption,
  categories: readonly string[],
  numericRange: NumericExtent
): string {
  if (colorOption.key === "kind") return KIND_COLOR_MAP[node.kind];
  if (colorOption.key === "layer") return LAYER_COLOR_MAP[node.layer];
  if (colorOption.key === "evidenceGrade") return GRADE_COLOR_MAP[node.evidenceGrade];

  if (colorOption.valueType === "categorical") {
    const raw = readRawDimensionValue(node, colorOption.key);
    const idx = categories.indexOf(raw === undefined ? "n/a" : String(raw));
    const safeIdx = idx >= 0 ? idx % CATEGORICAL_COLOR_TOKENS.length : 0;
    return CATEGORICAL_COLOR_TOKENS[safeIdx] ?? "var(--accent)";
  }

  const ratio = normalizeDimensionValue(node, colorOption, categories, numericRange);
  if (ratio >= 0.75) return "var(--accent)";
  if (ratio >= 0.45) return "var(--success)";
  if (ratio >= 0.15) return "var(--text-soft)";
  return "var(--muted)";
}

export function buildColorLegend(
  colorOption: DimensionOption,
  categories: readonly string[],
  numericRange: NumericExtent
): readonly LegendSwatch[] {
  if (colorOption.key === "kind") {
    return NODE_KIND_ORDER.map((kind) => ({ label: kind, color: KIND_COLOR_MAP[kind] }));
  }
  if (colorOption.key === "layer") {
    return LAYER_ORDER.map((layer) => ({ label: layer, color: LAYER_COLOR_MAP[layer] }));
  }
  if (colorOption.key === "evidenceGrade") {
    return EVIDENCE_GRADE_ORDER.map((grade) => ({ label: grade, color: GRADE_COLOR_MAP[grade] }));
  }
  if (colorOption.valueType === "categorical") {
    return categories.map((category, idx) => ({
      label: category,
      color: CATEGORICAL_COLOR_TOKENS[idx % CATEGORICAL_COLOR_TOKENS.length] ?? "var(--accent)"
    }));
  }
  const mid = (numericRange.low + numericRange.high) / 2;
  return [
    { label: `Low (${formatDimensionValueLabel(numericRange.low)})`, color: "var(--muted)" },
    { label: `Mid (${formatDimensionValueLabel(mid)})`, color: "var(--success)" },
    { label: `High (${formatDimensionValueLabel(numericRange.high)})`, color: "var(--accent)" }
  ];
}
