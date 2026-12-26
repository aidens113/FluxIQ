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

function propagationRuleSet(config: {
  readonly slug: string;
  readonly label: string;
  readonly sourcePredicate: string;
  readonly targetPredicate: string;
  readonly valueArgs: readonly FactTerm[];
  readonly includeDirectChild?: boolean;
}): readonly FactRule[] {
  const { slug, label, sourcePredicate, targetPredicate, valueArgs, includeDirectChild = true } = config;
  const rules: FactRule[] = [];
  if (includeDirectChild) {
    rules.push(
      l1FactRule({
        id: `l1.rule.container-${slug}`,
        name: `Propagate ${label} to parent container`,
        description: `Propagates a grounded ${sourcePredicate} observation on a child node to its parent container.`,
        stratum: 0,
        when: [
          whenClause(atom(sourcePredicate, variable("node", "nodeId"), ...valueArgs)),
          whenClause(atom("child_of", variable("node", "nodeId"), variable("parent", "nodeId")))
        ],
        assert: atom(targetPredicate, variable("parent", "nodeId"), ...valueArgs)
      })
    );
  }
  rules.push(
    l1FactRule({
      id: `l1.rule.group-${slug}`,
      name: `Propagate ${label} to owning repeating group`,
      description: `Propagates a grounded ${sourcePredicate} observation from any descendant node up to its record_owner group.`,
      stratum: 0,
      when: [
        whenClause(atom(sourcePredicate, variable("node", "nodeId"), ...valueArgs)),
        whenClause(atom("record_owner", variable("node", "nodeId"), variable("group", "nodeId")))
      ],
      assert: atom(targetPredicate, variable("group", "nodeId"), ...valueArgs)
    }),
    l1FactRule({
      id: `l1.rule.group-anchor-${slug}`,
      name: `Propagate ${label} to repeating group anchor row`,
      description: `Propagates a grounded ${sourcePredicate} observation through record_owner to the offset-0 record_member node.`,
      stratum: 0,
      when: [
        whenClause(atom(sourcePredicate, variable("node", "nodeId"), ...valueArgs)),
        whenClause(atom("record_owner", variable("node", "nodeId"), variable("group", "nodeId"))),
        whenClause(atom("record_member", variable("group", "nodeId"), variable("row", "nodeId"), literal("0")))
      ],
      assert: atom(targetPredicate, variable("row", "nodeId"), ...valueArgs)
    })
  );
  return rules;
}

/**
 * Universal domain-neutral stratified L1 FactRules (strata 0-5) shipped in FluxIQ Global Model v0.
 * Strictly acyclic: each stratum reads only base observations or strictly lower-stratum predicates.
 * Strata 0-3 remain open as headroom for L2 `view_state` producers (e.g. negating S2 predicates);
 * L1 `view_state` consumers sit at stratum 4 (`view_blocked`) and stratum 5 (`workflow_status`).
 */
export const GLOBAL_L1_RULES: readonly FactRule[] = [
  // Stratum 0: 1-hop child_of and deep record_owner propagation from grounded observations
  ...propagationRuleSet({
    slug: "price",
    label: "currency",
    sourcePredicate: "parsed_currency",
    targetPredicate: "container_price",
    valueArgs: [variable("amount", "number"), variable("currency", "string")]
  }),
  ...propagationRuleSet({
    slug: "rating",
    label: "rating",
    sourcePredicate: "parsed_rating",
    targetPredicate: "container_rating",
    valueArgs: [variable("value", "number"), variable("scale", "number")]
  }),
  ...propagationRuleSet({
    slug: "metric",
    label: "metric",
    sourcePredicate: "parsed_metric",
    targetPredicate: "record_metric",
    valueArgs: [variable("value", "number"), variable("unit", "string")]
  }),
  ...propagationRuleSet({
    slug: "date",
    label: "date",
    sourcePredicate: "parsed_date",
    targetPredicate: "record_date",
    valueArgs: [variable("isoDate", "string")]
  }),
  ...propagationRuleSet({
    slug: "duration",
    label: "duration",
    sourcePredicate: "parsed_duration",
    targetPredicate: "record_duration",
    valueArgs: [variable("seconds", "number")]
  }),
  ...propagationRuleSet({
    slug: "relative-time",
    label: "relative time",
    sourcePredicate: "parsed_relative_time",
    targetPredicate: "record_relative_time",
    valueArgs: [variable("deltaSeconds", "number")]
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
    id: "l1.rule.group-available-positive",
    name: "Propagate positive availability to owning repeating group",
    description: "Marks a record_owner group as available when any descendant node grounds positive availability.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("available"), literal("positive"))),
      whenClause(atom("record_owner", variable("node", "nodeId"), variable("group", "nodeId")))
    ],
    assert: atom("item_available", variable("group", "nodeId")),
    assertTruth: "true"
  }),
  l1FactRule({
    id: "l1.rule.group-available-negative",
    name: "Propagate negative availability to owning repeating group",
    description: "Marks a record_owner group as unavailable when any descendant node grounds negative availability.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("available"), literal("negative"))),
      whenClause(atom("record_owner", variable("node", "nodeId"), variable("group", "nodeId")))
    ],
    assert: atom("item_available", variable("group", "nodeId")),
    assertTruth: "false"
  }),
  l1FactRule({
    id: "l1.rule.group-anchor-available-positive",
    name: "Propagate positive availability to repeating group anchor row",
    description: "Marks the offset-0 record_member node available when any group descendant grounds positive availability.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("available"), literal("positive"))),
      whenClause(atom("record_owner", variable("node", "nodeId"), variable("group", "nodeId"))),
      whenClause(atom("record_member", variable("group", "nodeId"), variable("row", "nodeId"), literal("0")))
    ],
    assert: atom("item_available", variable("row", "nodeId")),
    assertTruth: "true"
  }),
  l1FactRule({
    id: "l1.rule.group-anchor-available-negative",
    name: "Propagate negative availability to repeating group anchor row",
    description: "Marks the offset-0 record_member node unavailable when any group descendant grounds negative availability.",
    stratum: 0,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("available"), literal("negative"))),
      whenClause(atom("record_owner", variable("node", "nodeId"), variable("group", "nodeId"))),
      whenClause(atom("record_member", variable("group", "nodeId"), variable("row", "nodeId"), literal("0")))
    ],
    assert: atom("item_available", variable("row", "nodeId")),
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

  // Stratum 1: derived control availability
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

  // Stratum 2: composite container purchasability and actionable submit controls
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
    id: "l1.rule.actionable-submit-control",
    name: "Gate submit_form to actionable available controls",
    description: "Marks a node actionable_submit_control only when submit_form is grounded on an available node offering an action.",
    stratum: 2,
    when: [
      whenClause(atom("phrase_concept", variable("node", "nodeId"), literal("submit_form"), literal("positive"))),
      whenClause(atom("offers_action", variable("node", "nodeId"), variable("action", "string"))),
      whenClause(atom("control_unavailable", variable("node", "nodeId")), "unknown")
    ],
    assert: atom("actionable_submit_control", variable("node", "nodeId"))
  }),

  // Stratum 4: blocked-view classification (leaves strata 0-3 open for L2 view_state producers)
  l1FactRule({
    id: "l1.rule.view-blocked-auth-gate",
    name: "Classify auth gate as blocked view",
    description: "Propagates auth_gate view state to view_blocked.",
    stratum: 4,
    when: [
      whenClause(atom("view_state", literal("auth_gate")))
    ],
    assert: atom("view_blocked", literal("auth_gate"))
  }),
  l1FactRule({
    id: "l1.rule.view-blocked-validation-error",
    name: "Classify validation error as blocked view",
    description: "Propagates validation_error view state to view_blocked.",
    stratum: 4,
    when: [
      whenClause(atom("view_state", literal("validation_error")))
    ],
    assert: atom("view_blocked", literal("validation_error"))
  }),

  // Stratum 5: workflow status (strictly above view_state S0-S3 and view_blocked S4)
  l1FactRule({
    id: "l1.rule.workflow-status-completed",
    name: "Derive completed workflow status",
    description: "Marks workflow_status as completed when order_confirmed is observed.",
    stratum: 5,
    when: [
      whenClause(atom("view_state", literal("order_confirmed")))
    ],
    assert: atom("workflow_status", literal("completed"))
  }),
  l1FactRule({
    id: "l1.rule.workflow-status-blocked",
    name: "Derive blocked workflow status",
    description: "Marks workflow_status as blocked when view_blocked holds for any reason.",
    stratum: 5,
    when: [
      whenClause(atom("view_blocked", variable("reason", "string")))
    ],
    assert: atom("workflow_status", literal("blocked"))
  })
];
