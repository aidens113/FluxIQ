import type {
  ConditionClause,
  FactAtom,
  FactRule,
  FactTerm,
  TruthValue
} from "@fluxiq/contracts/connections";

function variable(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(factAtom: FactAtom, expectedTruth: TruthValue = "true"): ConditionClause {
  return {
    atom: factAtom,
    expectedTruth
  };
}

interface L1FactRuleInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly stratum: number;
  readonly when: readonly ConditionClause[];
  readonly assert: FactAtom;
  readonly assertTruth?: TruthValue;
}

function l1FactRule(input: L1FactRuleInput): FactRule {
  return {
    kind: "fact",
    id: input.id,
    name: input.name,
    description: input.description,
    stratum: input.stratum,
    layer: "l1_global",
    evidenceGrade: "promoted",
    provenance: {
      supportCount: 1,
      distinctContextCount: 1,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: input.when.length,
      recencyMs: 0,
      linguisticMatchStrength: 1,
      supportIds: ["fluxiq-global-v0"],
      logicalCounterexampleIds: [],
      source: "fluxiq-global-v0"
    },
    when: [...input.when],
    assert: input.assert,
    assertTruth: input.assertTruth ?? "true",
    enabled: true
  };
}

/**
 * Universal domain-neutral stratified L1 FactRules (strata 0-2) shipped in FluxIQ Global Model v0.
 * Strictly acyclic: each stratum reads only base observations or strictly lower-stratum predicates.
 */
export const GLOBAL_L1_RULES: readonly FactRule[] = [
  // Stratum 0: direct propagation from grounded observations
  l1FactRule({
    id: "l1.rule.container-price",
    name: "Propagate currency to parent container",
    description: "Propagates a grounded currency observation on a child node to its parent container.",
    stratum: 0,
    when: [
      whenClause(atom("parsed_currency", variable("node", "nodeId"), variable("amount", "number"), variable("currency", "string"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("container_price", variable("parent", "nodeId"), variable("amount", "number"), variable("currency", "string"))
  }),
  l1FactRule({
    id: "l1.rule.container-rating",
    name: "Propagate rating to parent container",
    description: "Propagates a grounded rating observation on a child node to its parent container.",
    stratum: 0,
    when: [
      whenClause(atom("parsed_rating", variable("node", "nodeId"), variable("value", "number"), variable("scale", "number"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("container_rating", variable("parent", "nodeId"), variable("value", "number"), variable("scale", "number"))
  }),
  l1FactRule({
    id: "l1.rule.item-available-positive",
    name: "Propagate positive availability to parent container",
    description: "Marks a parent container as available when a child node grounds positive availability.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("available"), literal("positive"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("item_available", variable("parent", "nodeId")),
    assertTruth: "true"
  }),
  l1FactRule({
    id: "l1.rule.item-available-negative",
    name: "Propagate negative availability to parent container",
    description: "Marks a parent container as unavailable when a child node grounds negative availability.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("available"), literal("negative"))),
      whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
    ],
    assert: atom("item_available", variable("parent", "nodeId")),
    assertTruth: "false"
  }),
  l1FactRule({
    id: "l1.rule.view-state-order-confirmed",
    name: "Detect order confirmed view state",
    description: "Asserts view_state(order_confirmed) when any node grounds positive order confirmation.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("order_confirmed"), literal("positive")))
    ],
    assert: atom("view_state", literal("order_confirmed"))
  }),
  l1FactRule({
    id: "l1.rule.view-state-auth-gate",
    name: "Detect authentication gate view state",
    description: "Asserts view_state(auth_gate) when any node grounds an authentication gate prompt.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("auth_gate"), literal("neutral")))
    ],
    assert: atom("view_state", literal("auth_gate"))
  }),
  l1FactRule({
    id: "l1.rule.view-state-validation-error",
    name: "Detect validation error view state",
    description: "Asserts view_state(validation_error) when any node grounds a validation error cue.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("validation_error"), literal("negative")))
    ],
    assert: atom("view_state", literal("validation_error"))
  }),

  // Stratum 1: derived control availability and blocked-view classification
  l1FactRule({
    id: "l1.rule.control-unavailable-disabled",
    name: "Flag disabled control as unavailable",
    description: "Marks any node with disabled=true as control_unavailable.",
    stratum: 1,
    when: [
      whenClause(atom("node_attr", variable("node", "nodeId"), literal("disabled"), literal(true)))
    ],
    assert: atom("control_unavailable", variable("node", "nodeId"))
  }),
  l1FactRule({
    id: "l1.rule.control-unavailable-from-item",
    name: "Flag add-to-cart control inside unavailable item",
    description: "Marks an add_to_cart control unavailable when its parent item container is unavailable.",
    stratum: 1,
    when: [
      whenClause(atom("item_available", variable("parent", "nodeId")), "false"),
      whenClause(atom("child_of", variable("control", "nodeId"), variable("parent", "nodeId"))),
      whenClause(atom("phrase_concept", variable("control", "nodeId"), literal("add_to_cart"), literal("positive")))
    ],
    assert: atom("control_unavailable", variable("control", "nodeId"))
  }),
  l1FactRule({
    id: "l1.rule.view-blocked-auth-gate",
    name: "Classify auth gate as blocked view",
    description: "Propagates auth_gate view state to view_blocked.",
    stratum: 1,
    when: [
      whenClause(atom("view_state", literal("auth_gate")))
    ],
    assert: atom("view_blocked", literal("auth_gate"))
  }),
  l1FactRule({
    id: "l1.rule.view-blocked-validation-error",
    name: "Classify validation error as blocked view",
    description: "Propagates validation_error view state to view_blocked.",
    stratum: 1,
    when: [
      whenClause(atom("view_state", literal("validation_error")))
    ],
    assert: atom("view_blocked", literal("validation_error"))
  }),

  // Stratum 2: composite container purchasability and workflow status
  l1FactRule({
    id: "l1.rule.container-purchasable-true",
    name: "Derive purchasable container",
    description: "Marks a parent container purchasable when it has a known price and positive availability.",
    stratum: 2,
    when: [
      whenClause(atom("container_price", variable("parent", "nodeId"), variable("amount", "number"), variable("currency", "string"))),
      whenClause(atom("item_available", variable("parent", "nodeId")), "true")
    ],
    assert: atom("container_purchasable", variable("parent", "nodeId")),
    assertTruth: "true"
  }),
  l1FactRule({
    id: "l1.rule.container-purchasable-false",
    name: "Derive non-purchasable container",
    description: "Marks a parent container non-purchasable when item_available is false.",
    stratum: 2,
    when: [
      whenClause(atom("item_available", variable("parent", "nodeId")), "false")
    ],
    assert: atom("container_purchasable", variable("parent", "nodeId")),
    assertTruth: "false"
  }),
  l1FactRule({
    id: "l1.rule.workflow-status-completed",
    name: "Derive completed workflow status",
    description: "Marks workflow_status as completed when order_confirmed is observed.",
    stratum: 2,
    when: [
      whenClause(atom("view_state", literal("order_confirmed")))
    ],
    assert: atom("workflow_status", literal("completed"))
  }),
  l1FactRule({
    id: "l1.rule.workflow-status-blocked",
    name: "Derive blocked workflow status",
    description: "Marks workflow_status as blocked when view_blocked holds for any reason.",
    stratum: 2,
    when: [
      whenClause(atom("view_blocked", variable("reason", "string")))
    ],
    assert: atom("workflow_status", literal("blocked"))
  })
];
