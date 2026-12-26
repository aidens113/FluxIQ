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
    stratum: 4,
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

  // Stratum 1: derived offer comparisons and control unavailability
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

  // Stratum 2: offer attractiveness and confirmation gates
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
  },

  // Stratum 4: blocked/busy view classifications (leaves strata 0-3 open for L2 view_state producers)
  viewBlockedRule("required_error", "Classify required error as blocked view"),
  viewBlockedRule("network_error", "Classify network error as blocked view"),
  viewBlockedRule("server_error", "Classify server error as blocked view"),
  viewBlockedRule("mfa_verification", "Classify MFA challenge as blocked view"),
  viewBlockedRule("session_expired", "Classify expired session as blocked view"),
  {
    id: "l1.full.rule.view-busy-loading",
    name: "Classify loading state as busy view",
    description: "Marks the view busy while loading_state is active.",
    stratum: 4,
    when: [when(atom("view_state", lit("loading_state")))],
    assert: atom("view_busy", lit("loading_state"))
  },

  // Stratum 5: composite workflow status (strictly above view_state S0-S3 and view_blocked/view_busy S4)
  {
    id: "l1.full.rule.workflow-status-success",
    name: "Derive completed workflow status from success state",
    description: "Marks workflow_status as completed when success_state is observed.",
    stratum: 5,
    when: [when(atom("view_state", lit("success_state")))],
    assert: atom("workflow_status", lit("completed"))
  },
  {
    id: "l1.full.rule.workflow-status-busy",
    name: "Derive waiting status when view is busy",
    description: "Marks workflow_status as waiting_busy while view_busy holds.",
    stratum: 5,
    when: [when(atom("view_busy", v("reason", "string")))],
    assert: atom("workflow_status", lit("waiting_busy"))
  },

  // --- Wave 4 Strictly Stratified Non-Recursive STEM L1 Rules (Strata 0–2) ---
  // Stratum 0: math thresholds/tolerance, coding format/failure/retry/window, science units/pH/hazards
  {
    id: "l1.stem.math.metric-exceeds-threshold",
    name: "Detect metric exceeding upper limit",
    description: "Asserts metric_exceeds_threshold when a numeric reading exceeds its upper limit.",
    stratum: 0,
    when: [
      when(atom("metric_value", v("node", "nodeId"), v("metric", "string"), v("actual", "number"))),
      when(atom("metric_upper_limit", v("metric", "string"), v("limit", "number"))),
      when(atom("math_eval", lit("gt"), v("actual", "number"), v("limit", "number")))
    ],
    assert: atom("metric_exceeds_threshold", v("node", "nodeId"), v("metric", "string"))
  },
  {
    id: "l1.stem.math.metric-below-threshold",
    name: "Detect metric below lower limit",
    description: "Asserts metric_below_threshold when a numeric reading falls below its lower limit.",
    stratum: 0,
    when: [
      when(atom("metric_value", v("node", "nodeId"), v("metric", "string"), v("actual", "number"))),
      when(atom("metric_lower_limit", v("metric", "string"), v("limit", "number"))),
      when(atom("math_eval", lit("lt"), v("actual", "number"), v("limit", "number")))
    ],
    assert: atom("metric_below_threshold", v("node", "nodeId"), v("metric", "string"))
  },
  {
    id: "l1.stem.math.metric-within-tolerance",
    name: "Classify metric within tolerance band",
    description: "Asserts metric_within_tolerance when actual value lies within target +/- tolerance.",
    stratum: 0,
    when: [
      when(atom("metric_value", v("node", "nodeId"), v("metric", "string"), v("actual", "number"))),
      when(atom("metric_target_band", v("metric", "string"), v("target", "number"), v("tol", "number"))),
      when(atom("math_eval", lit("within_tolerance"), v("actual", "number"), v("target", "number"), v("tol", "number")))
    ],
    assert: atom("metric_within_tolerance", v("node", "nodeId"), v("metric", "string"))
  },
  {
    id: "l1.stem.math.metric-tolerance-breach",
    name: "Classify metric breaching tolerance band",
    description: "Asserts metric_tolerance_breach when actual value violates target +/- tolerance.",
    stratum: 0,
    when: [
      when(atom("metric_value", v("node", "nodeId"), v("metric", "string"), v("actual", "number"))),
      when(atom("metric_target_band", v("metric", "string"), v("target", "number"), v("tol", "number"))),
      when(
        atom("math_eval", lit("within_tolerance"), v("actual", "number"), v("target", "number"), v("tol", "number")),
        "false"
      )
    ],
    assert: atom("metric_tolerance_breach", v("node", "nodeId"), v("metric", "string"))
  },
  {
    id: "l1.stem.math.metric-relative-deviation",
    name: "Compute relative deviation of metric from target",
    description: "Computes (actual - target) / target via pure math_eval built-ins.",
    stratum: 0,
    when: [
      when(atom("metric_value", v("node", "nodeId"), v("metric", "string"), v("actual", "number"))),
      when(atom("metric_target_band", v("metric", "string"), v("target", "number"), v("tol", "number"))),
      when(atom("math_eval", lit("delta"), v("actual", "number"), v("target", "number"), v("delta", "number"))),
      when(atom("math_eval", lit("ratio"), v("delta", "number"), v("target", "number"), v("ratio", "number")))
    ],
    assert: atom("metric_relative_deviation", v("node", "nodeId"), v("metric", "string"), v("ratio", "number"))
  },
  {
    id: "l1.stem.coding.input-format-invalid",
    name: "Detect invalid typed format on node attribute",
    description: "Flags input_format_invalid when a node value fails its expected format_valid check.",
    stratum: 0,
    when: [
      when(atom("node_attr", v("node", "nodeId"), v("attr", "string"), v("val", "string"))),
      when(atom("expected_value_type", v("node", "nodeId"), v("concept", "string"))),
      when(atom("validated_by_format_kind", v("concept", "string"), v("kind", "string"))),
      when(atom("format_valid", v("kind", "string"), v("val", "string")), "false")
    ],
    assert: atom("input_format_invalid", v("node", "nodeId"), v("kind", "string"))
  },
  {
    id: "l1.stem.coding.input-format-valid",
    name: "Confirm valid typed format on node attribute",
    description: "Marks input_format_valid when a node value satisfies its expected format_valid check.",
    stratum: 0,
    when: [
      when(atom("node_attr", v("node", "nodeId"), v("attr", "string"), v("val", "string"))),
      when(atom("expected_value_type", v("node", "nodeId"), v("concept", "string"))),
      when(atom("validated_by_format_kind", v("concept", "string"), v("kind", "string"))),
      when(atom("format_valid", v("kind", "string"), v("val", "string")), "true")
    ],
    assert: atom("input_format_valid", v("node", "nodeId"), v("kind", "string"))
  },
  {
    id: "l1.stem.coding.operation-blocked-by-failure",
    name: "Derive blocked operation from active failure via prevents closure",
    description: "Propagates an active failure across prevents + requires chains to block dependent operations.",
    stratum: 0,
    when: [
      when(atom("active_failure", v("failure", "string"))),
      when(atom("prevents", v("failure", "string"), v("op", "string")))
    ],
    assert: atom("operation_blocked_by_failure", v("op", "string"), v("failure", "string"))
  },
  {
    id: "l1.stem.coding.unsafe-auto-retry-timeout",
    name: "Forbid blind retry of non-idempotent operation on timeout",
    description: "Blocks automatic retry on timeout_error when is_a(op, idempotent_operation) is false via disjoint_with.",
    stratum: 0,
    when: [
      when(atom("active_failure", lit("timeout_error"))),
      when(atom("candidate_operation", v("op", "string"))),
      when(atom("is_a", v("op", "string"), lit("idempotent_operation")), "false")
    ],
    assert: atom("unsafe_auto_retry", v("op", "string"), lit("timeout_error"))
  },
  {
    id: "l1.stem.coding.safe-auto-retry-timeout",
    name: "Allow retry of idempotent operation on timeout",
    description: "Marks timeout retry safe when candidate operation is proven idempotent.",
    stratum: 0,
    when: [
      when(atom("active_failure", lit("timeout_error"))),
      when(atom("candidate_operation", v("op", "string"))),
      when(atom("is_a", v("op", "string"), lit("idempotent_operation")), "true")
    ],
    assert: atom("safe_auto_retry", v("op", "string"), lit("timeout_error"))
  },
  {
    id: "l1.stem.coding.safe-auto-retry-rate-limit",
    name: "Allow retry of idempotent operation on rate limit",
    description: "Marks rate_limit_error retry safe when candidate operation is proven idempotent.",
    stratum: 0,
    when: [
      when(atom("active_failure", lit("rate_limit_error"))),
      when(atom("candidate_operation", v("op", "string"))),
      when(atom("is_a", v("op", "string"), lit("idempotent_operation")), "true")
    ],
    assert: atom("safe_auto_retry", v("op", "string"), lit("rate_limit_error"))
  },
  {
    id: "l1.stem.coding.within-maintenance-window",
    name: "Verify operation window falls during maintenance window",
    description: "Uses clock-free Allen temporal_rel(during) to verify maintenance window containment.",
    stratum: 0,
    when: [
      when(atom("operation_window", v("op", "string"), v("aStart", "string"), v("aEnd", "string"))),
      when(atom("maintenance_window", v("windowId", "string"), v("bStart", "string"), v("bEnd", "string"))),
      when(
        atom("temporal_rel", lit("during"), v("aStart", "string"), v("aEnd", "string"), v("bStart", "string"), v("bEnd", "string"))
      )
    ],
    assert: atom("within_maintenance_window", v("op", "string"), v("windowId", "string"))
  },
  {
    id: "l1.stem.science.sensor-reading-celsius",
    name: "Normalize temperature sensor reading to Celsius",
    description: "Uses affine unit_convert to convert temperature readings into Celsius.",
    stratum: 0,
    when: [
      when(atom("sensor_reading", v("sensor", "nodeId"), v("val", "number"), v("unit", "string"))),
      when(atom("unit_of", v("unit", "string"), lit("temperature"))),
      when(atom("unit_convert", v("val", "number"), v("unit", "string"), lit("celsius"), v("valC", "number")))
    ],
    assert: atom("sensor_temperature_celsius", v("sensor", "nodeId"), v("valC", "number"))
  },
  {
    id: "l1.stem.science.sensor-reading-kpa",
    name: "Normalize pressure sensor reading to kilopascals",
    description: "Uses dimensional unit_convert to convert pressure readings into kPa.",
    stratum: 0,
    when: [
      when(atom("sensor_reading", v("sensor", "nodeId"), v("val", "number"), v("unit", "string"))),
      when(atom("unit_of", v("unit", "string"), lit("pressure"))),
      when(atom("unit_convert", v("val", "number"), v("unit", "string"), lit("kPa"), v("valKpa", "number")))
    ],
    assert: atom("sensor_pressure_kpa", v("sensor", "nodeId"), v("valKpa", "number"))
  },
  {
    id: "l1.stem.science.ph-acidic",
    name: "Classify solution with pH below 7 as acidic",
    description: "Asserts ph_classified(sample, acid) when measured pH is strictly below 7.",
    stratum: 0,
    when: [
      when(atom("solution_ph", v("sample", "nodeId"), v("ph", "number"))),
      when(atom("math_eval", lit("lt"), v("ph", "number"), lit(7)))
    ],
    assert: atom("ph_classified", v("sample", "nodeId"), lit("acid"))
  },
  {
    id: "l1.stem.science.ph-alkaline",
    name: "Classify solution with pH above 7 as alkaline",
    description: "Asserts ph_classified(sample, base_alkali) when measured pH is strictly above 7.",
    stratum: 0,
    when: [
      when(atom("solution_ph", v("sample", "nodeId"), v("ph", "number"))),
      when(atom("math_eval", lit("gt"), v("ph", "number"), lit(7)))
    ],
    assert: atom("ph_classified", v("sample", "nodeId"), lit("base_alkali"))
  },
  {
    id: "l1.stem.science.hazard-mix-incompatibility",
    name: "Detect GHS hazard incompatibility between co-located reagents",
    description: "Flags hazard_incompatibility when two reagents in one container belong to incompatible hazard classes.",
    stratum: 0,
    when: [
      when(atom("container_reagent", v("container", "nodeId"), v("r1", "string"))),
      when(atom("container_reagent", v("container", "nodeId"), v("r2", "string"))),
      when(atom("is_a", v("r1", "string"), v("h1", "string"))),
      when(atom("is_a", v("r2", "string"), v("h2", "string"))),
      when(atom("incompatible_with", v("h1", "string"), v("h2", "string")))
    ],
    assert: atom("hazard_incompatibility", v("container", "nodeId"), v("h1", "string"), v("h2", "string"))
  },

  // Stratum 1: derived STEM constraint violations, thermal limits, blocked actions
  {
    id: "l1.stem.math.constraint-violated-upper",
    name: "Mark constraint violated on upper threshold breach",
    description: "Propagates metric_exceeds_threshold into constraint_status(constraint_violated).",
    stratum: 1,
    when: [when(atom("metric_exceeds_threshold", v("node", "nodeId"), v("metric", "string")))],
    assert: atom("constraint_status", v("node", "nodeId"), lit("constraint_violated"))
  },
  {
    id: "l1.stem.math.constraint-violated-lower",
    name: "Mark constraint violated on lower threshold breach",
    description: "Propagates metric_below_threshold into constraint_status(constraint_violated).",
    stratum: 1,
    when: [when(atom("metric_below_threshold", v("node", "nodeId"), v("metric", "string")))],
    assert: atom("constraint_status", v("node", "nodeId"), lit("constraint_violated"))
  },
  {
    id: "l1.stem.math.constraint-violated-tolerance",
    name: "Mark constraint violated on tolerance breach",
    description: "Propagates metric_tolerance_breach into constraint_status(constraint_violated).",
    stratum: 1,
    when: [when(atom("metric_tolerance_breach", v("node", "nodeId"), v("metric", "string")))],
    assert: atom("constraint_status", v("node", "nodeId"), lit("constraint_violated"))
  },
  {
    id: "l1.stem.coding.operation-blocked-by-invalid-input",
    name: "Block operation fed by invalid formatted input",
    description: "Marks an operation blocked when an input feeding it fails format_valid.",
    stratum: 1,
    when: [
      when(atom("input_format_invalid", v("node", "nodeId"), v("kind", "string"))),
      when(atom("feeds_operation", v("node", "nodeId"), v("op", "string")))
    ],
    assert: atom("operation_blocked_by_input", v("op", "string"), v("node", "nodeId"), v("kind", "string"))
  },
  {
    id: "l1.stem.science.thermal-boiling-exceeded",
    name: "Detect Celsius reading exceeding water boiling point",
    description: "Compares normalized Celsius sensor temperature against NIST water_boiling_celsius constant.",
    stratum: 1,
    when: [
      when(atom("sensor_temperature_celsius", v("sensor", "nodeId"), v("valC", "number"))),
      when(atom("physical_constant", lit("water_boiling_celsius"), v("boilC", "number"), lit("celsius"))),
      when(atom("math_eval", lit("gt"), v("valC", "number"), v("boilC", "number")))
    ],
    assert: atom("thermal_limit_exceeded", v("sensor", "nodeId"), lit("water_boiling_celsius"))
  },
  {
    id: "l1.stem.science.hazard-mix-blocked",
    name: "Block reagent mixing when hazard incompatibility exists",
    description: "Asserts action_blocked_reason for mix_reagents whenever hazard_incompatibility is derived.",
    stratum: 1,
    when: [
      when(atom("hazard_incompatibility", v("container", "nodeId"), v("h1", "string"), v("h2", "string")))
    ],
    assert: atom("action_blocked_reason", v("container", "nodeId"), lit("mix_reagents"), lit("hazard_incompatibility"))
  },

  // Stratum 2: STEM safety alerts & manual reconciliation gates
  {
    id: "l1.stem.science.sensor-alert-critical",
    name: "Raise safety alert on thermal limit breach",
    description: "Promotes thermal_limit_exceeded to a critical safety_alert.",
    stratum: 2,
    when: [when(atom("thermal_limit_exceeded", v("sensor", "nodeId"), v("limitName", "string")))],
    assert: atom("safety_alert", v("sensor", "nodeId"), lit("thermal_limit_exceeded"))
  },
  {
    id: "l1.stem.science.hazard-alert-critical",
    name: "Raise safety alert on blocked hazardous reagent mix",
    description: "Promotes blocked mix_reagents hazard incompatibility to a critical safety_alert.",
    stratum: 2,
    when: [
      when(atom("action_blocked_reason", v("container", "nodeId"), lit("mix_reagents"), lit("hazard_incompatibility")))
    ],
    assert: atom("safety_alert", v("container", "nodeId"), lit("hazard_incompatibility"))
  },
  {
    id: "l1.stem.coding.retry-blocked-escalation",
    name: "Require manual reconciliation for unsafe auto-retry",
    description: "Promotes unsafe_auto_retry to requires_manual_reconciliation.",
    stratum: 2,
    when: [when(atom("unsafe_auto_retry", v("op", "string"), v("failure", "string")))],
    assert: atom("requires_manual_reconciliation", v("op", "string"), v("failure", "string"))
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
