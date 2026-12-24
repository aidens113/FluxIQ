import type {
  ConditionClause,
  EvidenceGrade,
  FactAtom,
  FactTerm,
  InspectorEdgeKind,
  InspectorNodeKind,
  KnowledgeLayer,
  MethodStep,
  RunnerUpReason,
  TransitionActionSpec,
  TransitionExpectation
} from "fluxiq/connections/inspector";

const LAYER_LABELS: Readonly<Record<KnowledgeLayer, string>> = {
  l1_global: "L1 Global",
  l2_environment: "L2 Environment",
  l2_5_workspace: "L2.5 Workspace",
  l3_task: "L3 Task"
};

const KIND_LABELS: Readonly<Record<InspectorNodeKind, string>> = {
  concept: "Concept",
  fact: "Fact",
  lexicon: "Lexicon",
  fact_rule: "Fact Rule",
  transition_rule: "Transition Rule",
  method_rule: "Method Chunk"
};

const GRADE_LABELS: Readonly<Record<EvidenceGrade, string>> = {
  observed_fact: "Observed Fact",
  promoted: "Promoted",
  validated: "Validated",
  corroborated: "Corroborated",
  hypothesis: "Hypothesis",
  linguistic_hypothesis: "Linguistic Hypothesis",
  needs_refinement: "Needs Refinement",
  refuted: "Refuted"
};

const RUNNER_UP_LABELS: Readonly<Record<RunnerUpReason, string>> = {
  outranked: "Outranked",
  precondition_unknown: "Precondition Unknown",
  precondition_false: "Precondition False",
  needs_refinement: "Needs Refinement",
  blocked_by_safety: "Blocked by Safety",
  cycle_detected: "Cycle Detected"
};

export function formatLayerLabel(layer: KnowledgeLayer): string {
  return LAYER_LABELS[layer];
}

export function formatNodeKindLabel(kind: InspectorNodeKind): string {
  return KIND_LABELS[kind];
}

export function formatEvidenceGradeLabel(grade: EvidenceGrade): string {
  return GRADE_LABELS[grade];
}

export function formatEdgeKindLabel(kind: InspectorEdgeKind): string {
  return kind.replace(/_/g, " ");
}

export function formatRunnerUpReasonLabel(reason: RunnerUpReason): string {
  return RUNNER_UP_LABELS[reason];
}

export function buildItemHref(itemId: string): string {
  return `/connections/${encodeURIComponent(itemId)}`;
}

export function formatCompactNodeLabel(label: string): string {
  const segments = label.split(".");
  return segments.length > 2 ? segments[segments.length - 1] ?? label : label;
}

export function formatFactTerm(term: FactTerm): string {
  if (term.kind === "literal") {
    return typeof term.value === "string" ? `"${term.value}"` : String(term.value);
  }
  if (term.kind === "nodeId") {
    return `#${term.nodeId}`;
  }
  return term.valueType !== undefined ? `?${term.name}:${term.valueType}` : `?${term.name}`;
}

export function formatFactAtom(atom: FactAtom): string {
  return `${atom.predicate}(${atom.args.map(formatFactTerm).join(", ")})`;
}

export function formatConditionClause(clause: ConditionClause): string {
  const truthTag = clause.expectedTruth !== "true" ? ` == ${clause.expectedTruth}` : "";
  return `${formatFactAtom(clause.atom)}${truthTag}`;
}

export function formatActionSpec(action: TransitionActionSpec): string {
  const parts: string[] = [];
  if (action.target !== undefined) {
    parts.push(`target=${formatFactTerm(action.target)}`);
  }
  if (action.params !== undefined) {
    for (const [key, value] of Object.entries(action.params)) {
      parts.push(`${key}=${formatFactTerm(value)}`);
    }
  }
  return parts.length > 0 ? `${action.action}(${parts.join(", ")})` : `${action.action}()`;
}

export function formatTransitionExpectation(expectation: TransitionExpectation): string {
  switch (expectation.kind) {
    case "fact":
      return `fact ${formatFactAtom(expectation.atom)} = ${expectation.truth ?? "true"}`;
    case "node_added":
      return `node_added(${expectation.nodeVar ?? "*"}${
        expectation.nodePattern !== undefined ? ` matching ${formatFactAtom(expectation.nodePattern)}` : ""
      })`;
    case "node_removed":
      return `node_removed(${formatFactTerm(expectation.target)})`;
    case "attr_changed":
      return `attr_changed(${formatFactTerm(expectation.target)}.${expectation.attribute}${
        expectation.expectedValue !== undefined ? ` = ${formatFactTerm(expectation.expectedValue)}` : ""
      })`;
    case "context_changed":
      return `context_changed(${expectation.field}${
        expectation.expectedValue !== undefined ? ` = ${formatFactTerm(expectation.expectedValue)}` : ""
      })`;
    case "data_returned":
      return `data_returned(${expectation.key ?? "*"}${
        expectation.valueVar !== undefined ? ` -> ?${expectation.valueVar}` : ""
      })`;
  }
}

export function formatMethodStep(step: MethodStep): string {
  if (step.kind === "action") {
    const suffix = step.ruleId !== undefined ? ` [via ${step.ruleId}]` : "";
    return `ACTION ${formatActionSpec(step.action)}${suffix}`;
  }
  return `SUBGOAL ${formatFactAtom(step.goal)}`;
}
