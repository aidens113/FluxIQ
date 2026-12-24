import { factRuleSchema } from "../../../packages/contracts/src/connections.ts";
import type {
  ConditionClause,
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgeLayer,
  TruthValue
} from "../../../packages/contracts/src/connections.ts";

export const UNIVERSAL_L1_RULES_SOURCE = "fluxiq-ui-workflow-pack" as const;

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function when(factAtom: FactAtom, expectedTruth: TruthValue = "true"): ConditionClause {
  return { atom: factAtom, expectedTruth };
}

type RuleSpec = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly stratum: number;
  readonly when: readonly ConditionClause[];
  readonly assert: FactAtom;
  readonly assertTruth?: TruthValue;
};

function viewStateRule(concept: string, polarity: "positive" | "negative" | "neutral", name: string, description: string): RuleSpec {
  return {
    id: `l1.full.rule.view-state-${concept.replace(/_/g, "-")}`,
    name,
    description,
    stratum: 0,
    when: [when(atom("phrase_concept", v("node", "nodeId"), lit(concept), lit(polarity)))],
    assert: atom("view_state", lit(concept))
  };
}

function viewBlockedRule(reason: string, name: string): RuleSpec {
  return {
    id: `l1.full.rule.view-blocked-${reason.replace(/_/g, "-")}`,
    name,
    description: `Propagates ${reason} view state to view_blocked.`,
    stratum: 1,
    when: [when(atom("view_state", lit(reason)))],
    assert: atom("view_blocked", lit(reason))
  };
}

const UNIVERSAL_FULL_RULE_SPECS: readonly RuleSpec[] = [
  // Stratum 0: typed values, units, discounts, quantities, inventory, workflow & error states
  {
    id: "l1.full.rule.container-discount",
    name: "Propagate percentage discount to parent container",
    description: "Links a grounded percentage value on a child node to its parent container.",
    stratum: 0,
    when: [
      when(atom("parsed_percent", v("node", "nodeId"), v("percent", "number"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_discount", v("parent", "nodeId"), v("percent", "number"))
  },
  {
    id: "l1.full.rule.container-quantity",
    name: "Propagate counted quantity to parent container",
    description: "Links a grounded count and unit on a child node to its parent container.",
    stratum: 0,
    when: [
      when(atom("parsed_count", v("node", "nodeId"), v("count", "number"), v("unit", "string"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_quantity", v("parent", "nodeId"), v("count", "number"), v("unit", "string"))
  },
  {
    id: "l1.full.rule.container-date",
    name: "Propagate ISO date to parent container",
    description: "Links a grounded date on a child node to its parent container.",
    stratum: 0,
    when: [
      when(atom("parsed_date", v("node", "nodeId"), v("isoDate", "string"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_date", v("parent", "nodeId"), v("isoDate", "string"))
  },
  {
    id: "l1.full.rule.container-unit-dimension",
    name: "Infer measurement dimension for container quantity",
    description: "Maps a child count unit to its canonical measurement dimension on the parent container.",
    stratum: 0,
    when: [
      when(atom("parsed_count", v("node", "nodeId"), v("count", "number"), v("unit", "string"))),
      when(atom("unit_of", v("unit", "string"), v("dimension", "string"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_unit_dimension", v("parent", "nodeId"), v("unit", "string"), v("dimension", "string"))
  },
  {
    id: "l1.full.rule.convertible-unit-pair",
    name: "Identify convertible measurement unit for container",
    description: "Exposes exact unit conversion factors available for a container's grounded unit.",
    stratum: 0,
    when: [
      when(atom("parsed_count", v("node", "nodeId"), v("count", "number"), v("fromUnit", "string"))),
      when(atom("unit_conversion", v("fromUnit", "string"), v("toUnit", "string"), v("factor", "number"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom(
      "convertible_unit_pair",
      v("parent", "nodeId"),
      v("fromUnit", "string"),
      v("toUnit", "string"),
      v("factor", "number")
    )
  },
  {
    id: "l1.full.rule.container-currency-symbol",
    name: "Attach canonical currency symbol to priced container",
    description: "Links a container's grounded currency code to its canonical currency symbol.",
    stratum: 0,
    when: [
      when(atom("parsed_currency", v("node", "nodeId"), v("amount", "number"), v("currency", "string"))),
      when(atom("currency_symbol", v("currency", "string"), v("symbol", "string"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_currency_symbol", v("parent", "nodeId"), v("currency", "string"), v("symbol", "string"))
  },
  {
    id: "l1.full.rule.container-coupon",
    name: "Detect coupon or promo offer on container",
    description: "Marks a parent container when a child mentions a coupon or promo code.",
    stratum: 0,
    when: [
      when(atom("phrase_concept", v("node", "nodeId"), lit("coupon"), lit("positive"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_has_coupon", v("parent", "nodeId"))
  },
  {
    id: "l1.full.rule.container-free-shipping",
    name: "Detect free shipping badge on container",
    description: "Marks a parent container when a child indicates free shipping.",
    stratum: 0,
    when: [
      when(atom("phrase_concept", v("node", "nodeId"), lit("free_shipping"), lit("positive"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_free_shipping", v("parent", "nodeId"))
  },
  {
    id: "l1.full.rule.container-low-stock",
    name: "Detect low stock indicator on container",
    description: "Marks a parent container when a child reports low stock.",
    stratum: 0,
    when: [
      when(atom("phrase_concept", v("node", "nodeId"), lit("low_stock"), lit("negative"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("container_low_stock", v("parent", "nodeId"))
  },
  {
    id: "l1.full.rule.item-discontinued",
    name: "Propagate discontinued status to parent container",
    description: "Marks a parent container discontinued when a child grounds discontinued status.",
    stratum: 0,
    when: [
      when(atom("phrase_concept", v("node", "nodeId"), lit("discontinued"), lit("negative"))),
      when(atom("child_of", v("node", "nodeId"), v("parent", "nodeId")))
    ],
    assert: atom("item_discontinued", v("parent", "nodeId"))
  },
  viewStateRule("required_error", "negative", "Detect required field error view state", "Asserts view_state(required_error) when a required-field error cue appears."),
  viewStateRule("network_error", "negative", "Detect network error view state", "Asserts view_state(network_error) when a connection or timeout error appears."),
  viewStateRule("server_error", "negative", "Detect server error view state", "Asserts view_state(server_error) when a service failure notice appears."),
  viewStateRule("loading_state", "neutral", "Detect loading view state", "Asserts view_state(loading_state) when a busy or loading indicator appears."),
  viewStateRule("empty_state", "neutral", "Detect empty view state", "Asserts view_state(empty_state) when an empty list or no-items cue appears."),
  viewStateRule("success_state", "positive", "Detect success view state", "Asserts view_state(success_state) when a positive completion notice appears."),
  viewStateRule("mfa_verification", "neutral", "Detect multi-factor verification view state", "Asserts view_state(mfa_verification) when an identity verification challenge appears."),
  viewStateRule("session_expired", "negative", "Detect expired session view state", "Asserts view_state(session_expired) when a session expiration message appears."),
  {
    id: "l1.full.rule.confirmation-control",
    name: "Classify explicit confirmation control",
    description: "Marks a node grounding positive confirm semantics as a confirmation control.",
    stratum: 0,
    when: [when(atom("phrase_concept", v("node", "nodeId"), lit("confirm"), lit("positive")))],
    assert: atom("confirmation_control", v("node", "nodeId"))
  },
  {
    id: "l1.full.rule.destructive-control",
    name: "Classify destructive deletion control",
    description: "Marks a node grounding negative delete semantics as a destructive control.",
    stratum: 0,
    when: [when(atom("phrase_concept", v("node", "nodeId"), lit("delete"), lit("negative")))],
    assert: atom("destructive_control", v("node", "nodeId"))
  },

  // Stratum 1: derived offer comparisons, control unavailability, and blocked/busy classifications
  {
    id: "l1.full.rule.container-discounted-offer",
    name: "Classify container as discounted offer",
    description: "Marks a container with both a price and a percentage discount as a discounted offer.",
    stratum: 1,
    when: [
      when(atom("container_price", v("parent", "nodeId"), v("amount", "number"), v("currency", "string"))),
      when(atom("container_discount", v("parent", "nodeId"), v("percent", "number")))
    ],
    assert: atom("container_discounted_offer", v("parent", "nodeId"))
  },
  {
    id: "l1.full.rule.container-quantified-offer",
    name: "Classify priced container with unit quantity",
    description: "Marks a priced container that also reports a unit quantity for unit-price comparison.",
    stratum: 1,
    when: [
      when(atom("container_price", v("parent", "nodeId"), v("amount", "number"), v("currency", "string"))),
      when(atom("container_quantity", v("parent", "nodeId"), v("count", "number"), v("unit", "string")))
    ],
    assert: atom("container_quantified_offer", v("parent", "nodeId"), v("unit", "string"))
  },
  {
    id: "l1.full.rule.container-comparable-unit-offer",
    name: "Mark priced container eligible for cross-unit comparison",
    description: "Links a priced container to target units reachable via exact unit_conversion factors.",
    stratum: 1,
    when: [
      when(atom("container_price", v("parent", "nodeId"), v("amount", "number"), v("currency", "string"))),
      when(
        atom(
          "convertible_unit_pair",
          v("parent", "nodeId"),
          v("fromUnit", "string"),
          v("toUnit", "string"),
          v("factor", "number")
        )
      )
    ],
    assert: atom("container_comparable_unit_offer", v("parent", "nodeId"), v("fromUnit", "string"), v("toUnit", "string"))
  },
  {
    id: "l1.full.rule.control-unavailable-discontinued",
    name: "Flag add-to-cart control inside discontinued container",
    description: "Marks an add_to_cart control unavailable when its parent item is discontinued.",
    stratum: 1,
    when: [
      when(atom("item_discontinued", v("parent", "nodeId"))),
      when(atom("child_of", v("control", "nodeId"), v("parent", "nodeId"))),
      when(atom("phrase_concept", v("control", "nodeId"), lit("add_to_cart"), lit("positive")))
    ],
    assert: atom("control_unavailable", v("control", "nodeId"))
  },
  viewBlockedRule("required_error", "Classify required error as blocked view"),
  viewBlockedRule("network_error", "Classify network error as blocked view"),
  viewBlockedRule("server_error", "Classify server error as blocked view"),
  viewBlockedRule("mfa_verification", "Classify MFA challenge as blocked view"),
  viewBlockedRule("session_expired", "Classify expired session as blocked view"),
  {
    id: "l1.full.rule.view-busy-loading",
    name: "Classify loading state as busy view",
    description: "Marks the view busy while loading_state is active.",
    stratum: 1,
    when: [when(atom("view_state", lit("loading_state")))],
    assert: atom("view_busy", lit("loading_state"))
  },

  // Stratum 2: composite workflow status, offer attractiveness, and confirmation gates
  {
    id: "l1.full.rule.workflow-status-success",
    name: "Derive completed workflow status from success state",
    description: "Marks workflow_status as completed when success_state is observed.",
    stratum: 2,
    when: [when(atom("view_state", lit("success_state")))],
    assert: atom("workflow_status", lit("completed"))
  },
  {
    id: "l1.full.rule.workflow-status-busy",
    name: "Derive waiting status when view is busy",
    description: "Marks workflow_status as waiting_busy while view_busy holds.",
    stratum: 2,
    when: [when(atom("view_busy", v("reason", "string")))],
    assert: atom("workflow_status", lit("waiting_busy"))
  },
  {
    id: "l1.full.rule.container-best-value",
    name: "Identify discounted offer with free shipping",
    description: "Highlights a discounted container that also offers free shipping.",
    stratum: 2,
    when: [
      when(atom("container_discounted_offer", v("parent", "nodeId"))),
      when(atom("container_free_shipping", v("parent", "nodeId")))
    ],
    assert: atom("container_best_value", v("parent", "nodeId"))
  },
  {
    id: "l1.full.rule.requires-explicit-confirmation",
    name: "Flag destructive control for explicit confirmation",
    description: "Marks any destructive control as requiring explicit confirmation before execution.",
    stratum: 2,
    when: [when(atom("destructive_control", v("node", "nodeId")))],
    assert: atom("requires_explicit_confirmation", v("node", "nodeId"))
  }
];

/** Builds all 34 strictly stratified, acyclic universal L1 `FactRule`s for the full Global Model. */
export function buildUniversalL1Rules(layer: KnowledgeLayer = "l1_global"): readonly FactRule[] {
  return UNIVERSAL_FULL_RULE_SPECS.map((spec) =>
    factRuleSchema.parse({
      kind: "fact",
      id: spec.id,
      name: spec.name,
      description: spec.description,
      stratum: spec.stratum,
      layer,
      evidenceGrade: "promoted",
      provenance: {
        supportCount: 1,
        distinctContextCount: 1,
        logicalCounterexampleCount: 0,
        environmentFaultCount: 0,
        specificity: spec.when.length,
        recencyMs: 0,
        linguisticMatchStrength: 1,
        supportIds: [UNIVERSAL_L1_RULES_SOURCE],
        logicalCounterexampleIds: [],
        source: UNIVERSAL_L1_RULES_SOURCE
      },
      when: [...spec.when],
      assert: spec.assert,
      assertTruth: spec.assertTruth ?? "true",
      enabled: true
    })
  );
}
