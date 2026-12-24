import { computeKnowledgePackDigest } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel,
  ConceptLexiconEntry,
  ConditionClause,
  FactAtom,
  FactRule,
  FactTerm,
  KnowledgePack,
  KnowledgePackDigestInput,
  TransitionRule
} from "@fluxiq/contracts/connections";
import { FLUXIQ_GLOBAL_MODEL_V0 } from "../../global-model/index.ts";

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function v(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function whenClause(
  factAtom: FactAtom,
  expectedTruth?: "true" | "false" | "unknown"
): ConditionClause {
  return expectedTruth !== undefined ? { atom: factAtom, expectedTruth } : { atom: factAtom };
}

function l2Lexicon(
  id: string,
  concept: string,
  surfaceForms: readonly string[],
  polarity: "positive" | "negative" | "neutral" = "positive"
): ConceptLexiconEntry {
  return {
    id,
    concept,
    surfaceForms: [...surfaceForms],
    polarity,
    partOfSpeech: "phrase",
    layer: "l2_environment",
    evidenceGrade: "linguistic_hypothesis",
    matchWeight: 1,
    source: "shared-l2-pack"
  };
}

function l2FactRule(
  id: string,
  name: string,
  stratum: number,
  when: readonly ConditionClause[],
  assert: FactAtom
): FactRule {
  return {
    kind: "fact",
    id,
    name,
    stratum,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: 5,
      distinctContextCount: 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["shared-l2-pack"],
      logicalCounterexampleIds: [],
      source: "shared-l2-pack"
    },
    when: [...when],
    assert,
    enabled: true
  };
}

function l2TransitionRule(
  id: string,
  name: string,
  when: readonly ConditionClause[],
  action: string,
  target: FactTerm,
  safety: ActionSafetyLevel,
  options: {
    readonly params?: Readonly<Record<string, FactTerm>>;
    readonly supportCount?: number;
    readonly specificity?: number;
  } = {}
): TransitionRule {
  return {
    kind: "transition",
    id,
    name,
    layer: "l2_environment",
    evidenceGrade: "validated",
    provenance: {
      supportCount: options.supportCount ?? 5,
      distinctContextCount: 3,
      logicalCounterexampleCount: 0,
      environmentFaultCount: 0,
      specificity: options.specificity ?? when.length,
      recencyMs: 1_000,
      linguisticMatchStrength: 1,
      supportIds: ["shared-l2-pack"],
      logicalCounterexampleIds: [],
      source: "shared-l2-pack"
    },
    when: [...when],
    do: {
      action,
      target,
      ...(options.params !== undefined ? { params: { ...options.params } } : {})
    },
    expect: [],
    safety,
    enabled: true
  };
}

/**
 * ONE single domain-neutral L2 environment-class KnowledgePack layered on FLUXIQ_GLOBAL_MODEL_V0.
 * Contains ZERO per-scenario hardcoded screen names, refs, or site/app identifiers.
 */
export function buildSharedBenchmarkDomainPack(): KnowledgePack {
  const payload: KnowledgePackDigestInput = {
    schemaVersion: "1.0.0",
    id: "fluxiq.benchmark.shared-l2",
    version: "0.1.0",
    name: "Shared Benchmark Environment-Class Pack",
    description:
      "Single shared L2 pack proving symbolic reasoning across all 5 diverse synthetic benchmark environments.",
    layer: "l2_environment",
    dependsOn: [FLUXIQ_GLOBAL_MODEL_V0.id],
    facts: [],
    lexicon: [
      l2Lexicon("l2.lex.proceed-checkout", "proceed_checkout", [
        "review bag",
        "review cart",
        "review order",
        "proceed to summary",
        "review and pay",
        "continue to checkout"
      ]),
      l2Lexicon("l2.lex.confirm-order-ext", "confirm_order", [
        "finalize purchase",
        "complete checkout",
        "confirm and pay"
      ]),
      l2Lexicon("l2.lex.confirm-verification", "confirm_verification", [
        "confirm verification",
        "verify now",
        "complete verification",
        "unlock access"
      ])
    ],
    rules: [
      l2FactRule(
        "l2.fact.field-needs-required",
        "Detect empty required text field",
        0,
        [
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("text_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("required"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("value"), lit("")))
        ],
        atom("field_needs_input", v("field", "nodeId"))
      ),
      l2FactRule(
        "l2.fact.field-needs-invalid",
        "Detect empty invalid text field",
        0,
        [
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("text_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("invalid"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("value"), lit("")))
        ],
        atom("field_needs_input", v("field", "nodeId"))
      ),
      l2FactRule(
        "l2.fact.form-has-empty-required",
        "Mark form incomplete when required field is blank",
        1,
        [whenClause(atom("field_needs_input", v("field", "nodeId")))],
        atom("form_incomplete", lit("required"))
      ),
      l2TransitionRule(
        "l2.trans.enter-auth-credential",
        "Enter credential at authentication gate",
        [
          whenClause(atom("view_state", lit("auth_gate"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("credential_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("required"))),
          whenClause(atom("offers_action", v("field", "nodeId"), lit("enter_text"))),
          whenClause(atom("input_binding", lit("passcode"), v("code", "string")))
        ],
        "enter_text",
        v("field", "nodeId"),
        "reversible",
        { params: { text: v("code", "string") }, specificity: 6 }
      ),
      l2TransitionRule(
        "l2.trans.submit-auth-gate",
        "Submit authentication verification after entering credential",
        [
          whenClause(atom("view_state", lit("auth_gate"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("credential_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("entered"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("confirm_verification"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate")))
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible",
        { specificity: 6 }
      ),
      l2TransitionRule(
        "l2.trans.fill-required-field",
        "Populate empty required or invalid form field from input bindings",
        [
          whenClause(atom("field_needs_input", v("field", "nodeId"))),
          whenClause(atom("input_binding", v("key", "string"), v("text", "string"))),
          whenClause(atom("matches_query", v("field", "nodeId"), lit("label"), v("key", "string"))),
          whenClause(atom("offers_action", v("field", "nodeId"), lit("enter_text")))
        ],
        "enter_text",
        v("field", "nodeId"),
        "reversible",
        { params: { text: v("text", "string") }, specificity: 6 }
      ),
      l2TransitionRule(
        "l2.trans.fill-optional-field",
        "Populate empty optional form field once required fields are filled",
        [
          whenClause(atom("node_attr", v("field", "nodeId"), lit("role"), lit("text_field"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("status"), lit("optional"))),
          whenClause(atom("node_attr", v("field", "nodeId"), lit("value"), lit(""))),
          whenClause(atom("input_binding", v("key", "string"), v("text", "string"))),
          whenClause(atom("matches_query", v("field", "nodeId"), lit("label"), v("key", "string"))),
          whenClause(atom("offers_action", v("field", "nodeId"), lit("enter_text"))),
          whenClause(atom("form_incomplete", lit("required")), "unknown")
        ],
        "enter_text",
        v("field", "nodeId"),
        "reversible",
        { params: { text: v("text", "string") }, specificity: 5 }
      ),
      l2TransitionRule(
        "l2.trans.submit-form",
        "Submit completed intake form",
        [
          whenClause(atom("node_attr", v("anyField", "nodeId"), lit("role"), lit("text_field"))),
          whenClause(atom("form_incomplete", lit("required")), "unknown"),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("submit_form"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible",
        { specificity: 4 }
      ),
      l2TransitionRule(
        "l2.trans.read-record-list",
        "Read structured rows from visible record list",
        [
          whenClause(atom("active_goal_kind", lit("extract_data"))),
          whenClause(atom("offers_action", v("list", "nodeId"), lit("read_list"))),
          whenClause(atom("control_unavailable", v("list", "nodeId")), "unknown")
        ],
        "read_list",
        v("list", "nodeId"),
        "read_only",
        { supportCount: 10, specificity: 4 }
      ),
      l2TransitionRule(
        "l2.trans.advance-next-batch",
        "Advance to next slice when current slice has already been read",
        [
          whenClause(atom("active_goal_kind", lit("extract_data"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("next_batch"), lit("neutral"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "read_only",
        { supportCount: 4, specificity: 3 }
      ),
      l2TransitionRule(
        "l2.trans.open-catalog-item",
        "Open available flat catalog item",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("node_attr", v("item", "nodeId"), lit("role"), lit("catalog_item"))),
          whenClause(atom("node_attr", v("item", "nodeId"), lit("price"), v("price", "number"))),
          whenClause(atom("phrase_concept", v("item", "nodeId"), lit("available"), lit("positive"))),
          whenClause(atom("offers_action", v("item", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("item", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("item", "nodeId"),
        "read_only",
        { specificity: 6 }
      ),
      l2TransitionRule(
        "l2.trans.order-from-product-card",
        "Activate add-to-cart control inside an available nested product card",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("child_of", v("ctrl", "nodeId"), v("item", "nodeId"))),
          whenClause(atom("node_attr", v("item", "nodeId"), lit("price"), v("price", "number"))),
          whenClause(atom("phrase_concept", v("item", "nodeId"), lit("available"), lit("positive"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("add_to_cart"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible",
        { specificity: 8 }
      ),
      l2TransitionRule(
        "l2.trans.add-to-cart",
        "Activate standalone add-to-cart control on item detail view",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("add_to_cart"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible",
        { specificity: 4 }
      ),
      l2TransitionRule(
        "l2.trans.proceed-to-checkout",
        "Advance from basket/bag overview to purchase summary",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("proceed_checkout"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible",
        { specificity: 5 }
      ),
      l2TransitionRule(
        "l2.trans.commit-order",
        "Commit authorized financial order",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("confirm_order"), lit("positive"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("commit_order"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "commit_order",
        v("ctrl", "nodeId"),
        "lasting",
        { specificity: 7 }
      ),
      l2TransitionRule(
        "l2.trans.open-matching-item",
        "Activate actionable item matching targetQuery input binding",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("input_binding", lit("targetQuery"), v("query", "string"))),
          whenClause(atom("matches_query", v("item", "nodeId"), v("query", "string"))),
          whenClause(atom("offers_action", v("item", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("item", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("item", "nodeId"),
        "read_only",
        { specificity: 5 }
      ),
      l2TransitionRule(
        "l2.trans.complete-triage",
        "Activate triage completion control",
        [
          whenClause(atom("active_goal_kind", lit("achieve_facts"))),
          whenClause(atom("phrase_concept", v("ctrl", "nodeId"), lit("triage_flag"), lit("neutral"))),
          whenClause(atom("offers_action", v("ctrl", "nodeId"), lit("activate"))),
          whenClause(atom("control_unavailable", v("ctrl", "nodeId")), "unknown"),
          whenClause(atom("view_blocked", v("reason", "string")), "unknown")
        ],
        "activate",
        v("ctrl", "nodeId"),
        "reversible",
        { specificity: 5 }
      )
    ]
  };

  return {
    ...payload,
    digest: computeKnowledgePackDigest(payload)
  };
}
