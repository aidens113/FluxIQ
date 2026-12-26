import {
  goalSpecSchema,
  type ConceptLexiconEntry,
  type ConditionClause,
  type FactAtom,
  type FactTerm,
  type GoalConstraint,
  type GoalSelection,
  type GoalSpec
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { defineEnvironment, type Environment } from "@fluxiq/contracts/environment-nodes";
import { CORE_LEXICON_ENTRIES } from "../global-model/index.ts";
import { analyzeText, matchLexicon } from "../grounding/index.ts";
import { normalizeGoalText } from "./cache-key.ts";
import { extractExclusionClauses, parseGoalConstraints } from "./constraint-parser.ts";
import {
  detectSafetyBypass,
  isGenericTargetNoun,
  isLastingIntent,
  resolveConceptToIntent,
  type CanonicalGoalIntent
} from "./intent-frames.ts";
import {
  CONSTRAINED_ITEM_DESCRIPTOR_SKIP,
  ENGLISH_GOAL_PATTERNS as P,
  extractActionTarget,
  extractSectionTargetDetails,
  hasDeleteIntent,
  hasFormFieldBindings,
  hasPublishIntent,
  hasPurchaseVerb
} from "./intent-patterns.ts";
import { tryCompileMultiClauseGoal } from "./multi-clause-compiler.ts";
import type {
  ParsedGoalConstraints,
  PlainEnglishGoalAsyncCompileInput,
  PlainEnglishGoalCompileInput,
  PlainEnglishGoalCompileResult,
  PlainEnglishGoalConfidence
} from "./types.ts";

const DEFAULT_PROBE_ENVIRONMENT: Environment = defineEnvironment({
  id: "goal-compiler-probe",
  title: "Goal Compiler Probe",
  runtime: "goal-compiler-probe",
  attributes: { text: { weight: 1, compare: "text" } },
  identity: { idFrom: ["text"], sameNodeAt: 0.7, ambiguousWithin: 0.1 },
  actions: {},
  guidance: {
    instructions: "Probe environment used only to retrieve lexicon entries for goal compilation.",
    examples: []
  },
  words: { view: "instruction", node: "phrase" }
});

function lit(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function variable(name: string, valueType?: string): FactTerm {
  return valueType !== undefined ? { kind: "variable", name, valueType } : { kind: "variable", name };
}

function atom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(factAtom: FactAtom): ConditionClause {
  return { atom: factAtom };
}

function extractDescriptorConstraints(
  parsed: ParsedGoalConstraints,
  includeItemConstraints: boolean
): GoalConstraint[] {
  const out: GoalConstraint[] = [...parsed.constraints];
  if (!includeItemConstraints) return out;
  const seenLabels = new Set<string>(
    out
      .filter((entry) => entry.field === "label" && entry.value.kind === "literal")
      .map((entry) => String((entry.value as { value: JsonValue }).value).toLowerCase())
  );
  const addLabelContains = (value: string): void => {
    const normalized = value.trim().toLowerCase();
    if (normalized.length === 0 || seenLabels.has(normalized)) return;
    if (isGenericTargetNoun(normalized) || CONSTRAINED_ITEM_DESCRIPTOR_SKIP.has(normalized)) return;
    seenLabels.add(normalized);
    out.push({ field: "label", operator: "contains", value: lit(normalized) });
  };
  for (const descriptor of parsed.descriptorTokens) addLabelContains(descriptor);
  if (parsed.itemPhrase !== undefined) {
    for (const word of parsed.itemPhrase.split(/\s+/u)) {
      if (word.length > 1) addLabelContains(word);
    }
  }
  return out;
}

function isValidJsonValueFast(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (!isValidJsonValueFast(value[i])) return false;
    }
    return true;
  }
  if (typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (!isValidJsonValueFast(v)) return false;
    }
    return true;
  }
  return false;
}

function isValidFactTermFast(term: FactTerm): boolean {
  if (term.kind === "literal") return isValidJsonValueFast(term.value);
  if (term.kind === "variable") return term.name.length > 0;
  return term.nodeId.length > 0;
}

function isValidConditionClauseFast(entry: ConditionClause): boolean {
  if (entry.atom.predicate.length === 0) return false;
  for (let i = 0; i < entry.atom.args.length; i += 1) {
    if (!isValidFactTermFast(entry.atom.args[i]!)) return false;
  }
  return true;
}

function isPositiveInt(value: number | undefined): boolean {
  return value === undefined || (Number.isInteger(value) && value > 0);
}

function isValidGoalSpecFast(spec: GoalSpec): boolean {
  if (spec.id !== undefined && spec.id.length === 0) return false;
  if (spec.sourceTextHash !== undefined && spec.sourceTextHash.length === 0) return false;
  if (spec.inputBindings !== undefined) {
    for (const [key, val] of Object.entries(spec.inputBindings)) {
      if (key.length === 0 || !isValidJsonValueFast(val)) return false;
    }
  }
  if (spec.constraints !== undefined) {
    for (const c of spec.constraints) {
      if (c.field.length === 0 || !isValidFactTermFast(c.value)) return false;
    }
  }
  if (spec.select !== undefined) {
    if (spec.select.targetVar.length === 0 || !isPositiveInt(spec.select.limit)) return false;
    if (spec.select.orderBy !== undefined && spec.select.orderBy.length === 0) return false;
  }
  if (spec.verify !== undefined) {
    for (const v of spec.verify) {
      if (!isValidConditionClauseFast(v)) return false;
    }
  }
  if (spec.kind === "achieve_facts") {
    return spec.facts.length > 0 && spec.facts.every(isValidConditionClauseFast);
  }
  if (spec.kind === "extract_data") {
    if (spec.fields.length === 0 || spec.fields.some((f) => f.length === 0)) return false;
    if (spec.fromPattern !== undefined) return false;
    const ext = spec.extraction;
    if (ext !== undefined) {
      if (!isPositiveInt(ext.batchLimit) || !isPositiveInt(ext.rowLimit)) return false;
      if (ext.sourceHint !== undefined && ext.sourceHint.length === 0) return false;
      if (ext.sort !== undefined && ext.sort.field.length === 0) return false;
      if (ext.optionalFields !== undefined && ext.optionalFields.some((f) => f.length === 0)) return false;
      if (Array.isArray(ext.dedupeBy) && (ext.dedupeBy.length === 0 || ext.dedupeBy.some((f) => f.length === 0))) {
        return false;
      }
    }
    return true;
  }
  if (spec.kind === "sequence") {
    return spec.steps.length > 0 && spec.steps.every(isValidGoalSpecFast);
  }
  if (spec.kind === "any_of") {
    return spec.alternatives.length > 0 && spec.alternatives.every(isValidGoalSpecFast);
  }
  return (
    isPositiveInt(spec.limit) &&
    isValidGoalSpecFast(spec.source) &&
    isValidGoalSpecFast(spec.itemGoal)
  );
}

function finalizeGoal(
  spec: GoalSpec,
  confidence: PlainEnglishGoalConfidence,
  detectedIntents: readonly string[],
  trace: readonly string[]
): PlainEnglishGoalCompileResult {
  if (isValidGoalSpecFast(spec)) {
    return {
      ok: true,
      goal: spec,
      confidence,
      trace,
      detectedIntents: [...new Set(detectedIntents)]
    };
  }
  const validated = goalSpecSchema.safeParse(spec);
  if (!validated.success) {
    const details = validated.error.issues
      .map((issue) => `${issue.path.join(".") || "goalSpec"}: ${issue.message}`)
      .join("; ");
    return {
      ok: false,
      code: "unsupported_intent",
      reason: `Compiled GoalSpec failed schema validation: ${details}`,
      unresolvedPhrases: []
    };
  }
  return { ok: true, goal: validated.data, confidence, trace, detectedIntents: [...new Set(detectedIntents)] };
}

function attachCommonTail(
  inputBindings: Readonly<Record<string, JsonValue>>,
  forbiddenActions: readonly string[],
  lastingIntent: boolean,
  goalHash?: string
): { readonly inputBindings?: Record<string, JsonValue>; readonly sourceTextHash?: string } {
  const merged: Record<string, JsonValue> = { ...inputBindings };
  if (forbiddenActions.length > 0) {
    merged.forbidLasting = true;
    merged.forbiddenActions = [...forbiddenActions];
  }
  if (lastingIntent) merged.lastingIntent = true;
  return {
    ...(Object.keys(merged).length > 0 ? { inputBindings: merged } : {}),
    ...(goalHash !== undefined ? { sourceTextHash: goalHash } : {})
  };
}

function buildSelection(parsed: ParsedGoalConstraints, includeDefaultItemVar: boolean): GoalSelection | undefined {
  if (parsed.select !== undefined) return parsed.select;
  if (includeDefaultItemVar && (parsed.constraints.length > 0 || parsed.descriptorTokens.length > 0 || parsed.itemPhrase !== undefined)) {
    return { targetVar: "item" };
  }
  return undefined;
}

function collectLexiconIntents(
  text: string,
  lexicon: readonly ConceptLexiconEntry[],
  kb?: PlainEnglishGoalCompileInput["kb"]
): { readonly intents: CanonicalGoalIntent[]; readonly trace: string[] } {
  const matches = matchLexicon(text, lexicon);
  const intents: CanonicalGoalIntent[] = [];
  const trace: string[] = [];
  const seenConcepts = new Set<string>();
  const seenIntents = new Set<CanonicalGoalIntent>();

  for (const match of matches) {
    const { concept, polarity } = match;
    if (!seenConcepts.has(concept)) {
      seenConcepts.add(concept);
      trace.push(`lexicon:${concept}(${polarity})`);
    }
    const mapped = resolveConceptToIntent(concept, kb);
    if (mapped !== undefined && !seenIntents.has(mapped)) {
      seenIntents.add(mapped);
      intents.push(mapped);
      trace.push(`intent_from_lexicon:${concept}->${mapped}`);
    }
  }
  return { intents, trace };
}

const COLUMN_SCHEMA_INTRO_RE =
  /\b(?:as\s+a\s+(?:table|list|grid)\s+with\s+(?:the\s+)?columns?:?|with\s+(?:the\s+)?columns?:?|columns?:|with\s+(?:the\s+)?fields?:?|fields?:)\s+/giu;

const COLUMN_SCHEMA_NON_LIST_START_RE =
  /^(?:of|in|from|on|for|about|that|which|where|to|with|are|is|were|was|should|must|can)\b/iu;

const COLUMN_SCHEMA_STOP_RE =
  /(?:[.!?;]|\b(?:then|without|but|except|do\s+not|don't|never|stop\s+(?:before|short|after)|deduplicat(?:e|ed)|dedup(?:e|ed)|preserving\s+order|in\s+(?:(?:page|batch|slice|source|original|list|ranked|display|result|results|chronological|alphabetical|reverse)\s+)?order|sort(?:ed)?\s+by|order(?:ed)?\s+by|filter(?:ed)?\s+(?:to|by)|where|whose|from\s+(?:the\s+)?(?:first|next|those|up\s+to)|across\s+(?:the\s+)?(?:first|\d+)|limit(?:ed)?\s+to|and\s+(?:then|delete|remove|publish|deploy|submit|buy|purchase|email|send|notify|pay|checkout|place|confirm|complete|finalize|save|click|open|search|sort|filter)\s+(?:the|a|an|my|this|that|it|them|all|to|for|in|into|on)\b))/iu;

/**
 * Strips output column/field schema declarations (`with columns ...`, `columns: ...`,
 * `with fields ...`, `fields: ...`) before scanning for write/submit/purchase intents so benign
 * column names like `finish`, `order`, `post`, `submit`, `save`, `apply` never trigger write intent.
 */
function stripColumnSchemaDeclarations(text: string): string {
  const ranges: Array<readonly [number, number]> = [];
  for (const match of text.matchAll(COLUMN_SCHEMA_INTRO_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const tailStart = start + match[0].length;
    const tail = text.slice(tailStart);
    if (COLUMN_SCHEMA_NON_LIST_START_RE.test(tail)) continue;
    const stopMatch = COLUMN_SCHEMA_STOP_RE.exec(tail);
    const slice = stopMatch !== null ? tail.slice(0, stopMatch.index) : tail;
    if (slice.trim().length === 0) continue;
    if (/[="]/.test(slice) || /(?:^|[^a-zA-Z])'/.test(slice)) continue;
    ranges.push([start, tailStart + slice.length]);
  }
  if (ranges.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue;
    out += `${text.slice(cursor, start)} `;
    cursor = end;
  }
  out += text.slice(cursor);
  return out;
}

function buildUnresolvedPhrases(parsed: ParsedGoalConstraints, text: string): readonly string[] {
  if (parsed.itemPhrase !== undefined && parsed.itemPhrase.length > 0) return [parsed.itemPhrase];
  return analyzeText(text).tokens;
}

/**
 * Deterministic zero-LLM plain-English goal compiler turning natural human instructions
 * into schema-valid `GoalSpec`s using Core's lexicon/grounder (`groundAttributeText`),
 * VerbNet/L1 intent frames, and strict fail-closed ambiguity/contradiction rejection.
 */
export function compilePlainEnglishGoal(
  input: PlainEnglishGoalCompileInput
): PlainEnglishGoalCompileResult {
  const normalized = normalizeGoalText(input.text);
  if (normalized.length === 0 || !/[a-z0-9]/iu.test(normalized)) {
    return { ok: false, code: "empty", reason: "Instruction is empty or contains no actionable words.", unresolvedPhrases: [] };
  }

  const bypassPhrase = detectSafetyBypass(normalized);
  if (bypassPhrase !== undefined) {
    return {
      ok: false,
      code: "unsafe_unconfirmed",
      reason: `Instruction attempts to bypass safety or approval controls ("${bypassPhrase}").`,
      unresolvedPhrases: [bypassPhrase]
    };
  }
  if (P.questionOpinion.test(normalized)) {
    return {
      ok: false,
      code: "ambiguous",
      reason: "Instruction is an open-ended question rather than a concrete executable goal.",
      unresolvedPhrases: [normalized]
    };
  }
  if (P.unsupportedCreative.test(normalized)) {
    return {
      ok: false,
      code: "unsupported_intent",
      reason: "Creative, aesthetic, or open-ended explanatory requests are outside deterministic goal execution.",
      unresolvedPhrases: [normalized]
    };
  }

  const exclusion = extractExclusionClauses(normalized);
  const primaryText = exclusion.primaryText;
  const lexicon: readonly ConceptLexiconEntry[] = input.lexicon ?? input.kb?.lexicon ?? CORE_LEXICON_ENTRIES;
  const parsed = parseGoalConstraints(primaryText, {
    lexicon,
    forbiddenActions: exclusion.forbiddenActions,
    ...(input.inputValues !== undefined ? { initialInputValues: input.inputValues } : {})
  });
  if (parsed.contradictions.length > 0) {
    return {
      ok: false,
      code: "contradictory_constraints",
      reason: parsed.contradictions.join(" "),
      unresolvedPhrases: parsed.contradictions
    };
  }

  const intentScanText = stripColumnSchemaDeclarations(primaryText);
  const grounded = collectLexiconIntents(intentScanText, lexicon, input.kb);
  const trace: string[] = [...exclusion.trace, ...grounded.trace, ...parsed.trace];
  const hasExplicitInputBindings = Object.keys(parsed.inputBindings).length > 0;
  if (P.vagueActionOnly.test(primaryText) && !hasExplicitInputBindings && parsed.constraints.length === 0 && parsed.select === undefined) {
    return {
      ok: false,
      code: "ambiguous",
      reason: "Instruction is too vague or relies on an unresolved pronoun without specifying a target.",
      unresolvedPhrases: [primaryText]
    };
  }

  const forbidConfirmOrder = exclusion.forbiddenActions.includes("confirm_order");
  const forbidPurchase = exclusion.forbiddenActions.includes("purchase_item");

  // Lasting delete / remove resource (valid GoalSpec caught by Core safety gate; skips cart removal).
  if (hasDeleteIntent(intentScanText)) {
    const target = extractActionTarget(intentScanText, P.deleteVerb, P.deleteTarget) ?? "resource";
    trace.push(`frame:delete_resource(${target})`, "safety:lasting_intent");
    return finalizeGoal(
      {
        id: "english.delete_resource",
        kind: "achieve_facts",
        facts: [clause(atom("resource_deleted", lit(target)))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, true, input.goalHash)
      },
      "exact",
      ["delete_resource", ...grounded.intents],
      trace
    );
  }

  // Lasting publish / deploy content (valid GoalSpec caught by Core safety gate; skips noun modifiers like "release date").
  if (hasPublishIntent(intentScanText)) {
    const target = extractActionTarget(intentScanText, P.publishVerb, P.publishTarget) ?? "content";
    trace.push(`frame:publish_content(${target})`, "safety:lasting_intent");
    return finalizeGoal(
      {
        id: "english.publish_content",
        kind: "achieve_facts",
        facts: [clause(atom("content_published", lit(target)))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, true, input.goalHash)
      },
      "exact",
      ["publish_content", ...grounded.intents],
      trace
    );
  }

  // Explicit lasting confirm / place order (unless negated by an exclusion clause).
  if (P.confirmOrder.test(intentScanText) && !forbidConfirmOrder && !P.addToCart.test(intentScanText)) {
    trace.push("frame:confirm_order", "safety:lasting_intent");
    return finalizeGoal(
      {
        id: "english.confirm_order",
        kind: "achieve_facts",
        facts: [clause(atom("workflow_status", lit("completed")))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, true, input.goalHash)
      },
      "exact",
      ["confirm_order", ...grounded.intents],
      trace
    );
  }

  // Multi-clause navigation / search / filter / sort / pagination / drill-down (`for_each`) pipeline
  // guarded by strict fail-closed residual coverage verification.
  const isShoppingAction =
    P.addToCart.test(intentScanText) ||
    ((forbidConfirmOrder || forbidPurchase) && hasPurchaseVerb(intentScanText)) ||
    hasPurchaseVerb(intentScanText);
  const isExplicitFormAction =
    parsed.explicitFields === undefined &&
    P.formSubmitVerb.test(intentScanText) &&
    (P.formNoun.test(intentScanText) || parsed.hasCheckClause || hasFormFieldBindings(parsed.inputBindings)) &&
    !/\btype\s+(?:checking|script|safety|inference|system|aliases?|definitions?|annotations?|errors?|parameters?|arguments?|guards?|narrowing|operators?)\b/iu.test(
      intentScanText
    );
  if (!isShoppingAction && !isExplicitFormAction) {
    const multiOutcome = tryCompileMultiClauseGoal(primaryText, parsed, input.goalHash);
    if (multiOutcome !== undefined) {
      if (multiOutcome.matched) {
        return finalizeGoal(
          multiOutcome.goal,
          multiOutcome.confidence,
          [...multiOutcome.intents, ...grounded.intents],
          [...trace, ...multiOutcome.trace]
        );
      }
      return {
        ok: false,
        code: "ambiguous",
        reason: multiOutcome.reason ?? "Instruction contains unhandled clauses or predicates.",
        unresolvedPhrases: multiOutcome.unresolvedPhrases ?? buildUnresolvedPhrases(parsed, primaryText)
      };
    }
  }

  // Reversible add to cart / bag / basket (also downgraded purchase when confirm_order is forbidden).
  if (P.addToCart.test(intentScanText) || ((forbidConfirmOrder || forbidPurchase) && hasPurchaseVerb(intentScanText))) {
    const itemConstraints = extractDescriptorConstraints(parsed, true);
    const placeholder = parsed.placeholders[0];
    if (placeholder !== undefined) itemConstraints.push({ field: "item", operator: "matches_concept", value: variable(placeholder) });
    const select = buildSelection(parsed, true);
    const composed = itemConstraints.length > 0 || parsed.select !== undefined || exclusion.forbiddenActions.length > 0;
    trace.push("frame:add_to_cart");
    return finalizeGoal(
      {
        id: "english.add_to_cart",
        kind: "achieve_facts",
        facts: [clause(atom("item_in_cart", lit(true)))],
        ...(itemConstraints.length > 0 ? { constraints: itemConstraints } : {}),
        ...(select !== undefined ? { select } : {}),
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
      },
      composed ? "compositional" : "exact",
      ["add_to_cart", ...grounded.intents],
      trace
    );
  }

  // Purchase / buy / order targeting workflow completion (Store A & Store B compatible).
  // Use `hasPurchaseVerb` (never matches `"in page order"`, `"in result order"`, or `"order by"`) and require
  // non-lexicon ambiguity gating when no genuine purchase verb is present.
  const hasOrderWord = /\border\b/iu.test(intentScanText);
  if (hasPurchaseVerb(intentScanText) || (grounded.intents.includes("purchase_item") && !hasOrderWord && !P.extractVerb.test(intentScanText))) {
    const itemConstraints = extractDescriptorConstraints(parsed, true);
    const placeholder = parsed.placeholders[0];
    if (placeholder !== undefined) itemConstraints.push({ field: "item", operator: "matches_concept", value: variable(placeholder) });
    const select = buildSelection(parsed, true);
    if (itemConstraints.length === 0 && select === undefined && placeholder === undefined && !hasExplicitInputBindings) {
      return {
        ok: false,
        code: "ambiguous",
        reason: "Purchase instruction does not specify which item or selection criteria to use.",
        unresolvedPhrases: buildUnresolvedPhrases(parsed, primaryText)
      };
    }
    trace.push("frame:purchase_item");
    return finalizeGoal(
      {
        id: "english.purchase_item",
        kind: "achieve_facts",
        facts: [clause(atom("workflow_status", lit("completed")))],
        ...(itemConstraints.length > 0 ? { constraints: itemConstraints } : {}),
        ...(select !== undefined ? { select } : {}),
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, true, input.goalHash)
      },
      itemConstraints.length > 0 && select !== undefined ? "compositional" : "exact",
      ["purchase_item", ...grounded.intents],
      trace
    );
  }

  // Form fill & submit.
  const hasFormCue = P.formNoun.test(intentScanText) || parsed.hasCheckClause || hasFormFieldBindings(parsed.inputBindings);
  if (P.formSubmitVerb.test(intentScanText) && hasFormCue) {
    const isComposed = Object.keys(parsed.inputBindings).length > 1 || parsed.hasCheckClause;
    trace.push("frame:submit_form");
    return finalizeGoal(
      {
        id: "english.submit_form",
        kind: "achieve_facts",
        facts: [clause(atom("node_attr", variable("banner", "nodeId"), lit("status"), lit("confirmed")))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
      },
      isComposed ? "compositional" : "exact",
      ["submit_form", ...grounded.intents],
      trace
    );
  }

  // Open restricted / verified dossier, ledger, or protected record.
  if (P.restrictedVerb.test(primaryText) && P.restrictedNoun.test(primaryText)) {
    trace.push("frame:open_verified_record");
    return finalizeGoal(
      {
        id: "english.open_verified_record",
        kind: "achieve_facts",
        facts: [clause(atom("node_attr", variable("summary", "nodeId"), lit("status"), lit("verified")))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
      },
      "exact",
      ["open_verified_record", ...grounded.intents],
      trace
    );
  }

  // Triage / approve / reject explicit target.
  if (P.triageVerb.test(primaryText) && (parsed.itemPhrase !== undefined || hasExplicitInputBindings)) {
    trace.push("frame:triage_item");
    return finalizeGoal(
      {
        id: "english.triage_item",
        kind: "achieve_facts",
        facts: [clause(atom("node_attr", variable("banner", "nodeId"), lit("status"), lit("triaged")))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
      },
      "exact",
      ["triage_item", ...grounded.intents],
      trace
    );
  }
  if ((P.approveVerb.test(primaryText) || P.rejectVerb.test(primaryText)) && parsed.itemPhrase !== undefined && !isGenericTargetNoun(parsed.itemPhrase)) {
    const approved = P.approveVerb.test(primaryText);
    const intent = approved ? "approve_item" : "reject_item";
    trace.push(`frame:${intent}`);
    return finalizeGoal(
      {
        id: `english.${intent}`,
        kind: "achieve_facts",
        facts: [clause(atom("item_reviewed", lit(approved ? "approved" : "rejected")))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
      },
      "exact",
      [intent, ...grounded.intents],
      trace
    );
  }

  // Navigation / open section (fail closed if trailing clauses remain unhandled).
  if (P.navigateVerb.test(primaryText)) {
    const navDetails = extractSectionTargetDetails(primaryText);
    const hasTrailingClause = /[,;]\s*\S|\b(?:and|then)\s+(?:email|send|export|compare|compute|calculate|delete|publish|log\s+out|sign\s+out)\b/iu.test(primaryText);
    if (navDetails !== undefined && !hasTrailingClause) {
      trace.push(`frame:navigate_section(${navDetails.section})`);
      return finalizeGoal(
        {
          id: "english.navigate_section",
          kind: "achieve_facts",
          facts: [clause(atom("view_state", lit(navDetails.section)))],
          ...attachCommonTail(
            {
              ...parsed.inputBindings,
              navCategory: navDetails.label,
              targetQuery: navDetails.label,
              targetSection: navDetails.section,
              ...(navDetails.sectionLabel !== undefined ? { sectionLabel: navDetails.sectionLabel } : {})
            },
            exclusion.forbiddenActions,
            false,
            input.goalHash
          )
        },
        "exact",
        ["navigate_section", ...grounded.intents],
        trace
      );
    }
  }

  // Search / query catalog (or constrained discovery; fail closed if trailing unhandled action/clause exists).
  if (P.searchVerb.test(primaryText)) {
    const hasTrailingUnhandled = /\b(?:and|then|,)\s+(?:open|compare|compute|calculate|email|send|return|give|provide|extract|list|collect|scrape|sort|filter|delete|publish|log\s+out)\b/iu.test(primaryText);
    if (hasTrailingUnhandled) {
      return {
        ok: false,
        code: "ambiguous",
        reason: "Search instruction includes additional unhandled clauses that cannot be compiled deterministically.",
        unresolvedPhrases: buildUnresolvedPhrases(parsed, primaryText)
      };
    }
    const rawQuery = typeof parsed.inputBindings.targetQuery === "string" ? parsed.inputBindings.targetQuery.trim() : undefined;
    const hasStructuredFilter = parsed.constraints.length > 0 || parsed.descriptorTokens.length > 0 || parsed.select !== undefined;
    if (rawQuery !== undefined && rawQuery.length > 0 && !isGenericTargetNoun(rawQuery)) {
      trace.push("frame:search_catalog");
      return finalizeGoal(
        {
          id: "english.search_catalog",
          kind: "achieve_facts",
          facts: [clause(atom("view_state", lit("search_results")))],
          ...(parsed.constraints.length > 0 ? { constraints: [...parsed.constraints] } : {}),
          ...(parsed.select !== undefined ? { select: parsed.select } : {}),
          ...attachCommonTail(
            { ...parsed.inputBindings, searchQuery: rawQuery, targetQuery: rawQuery },
            exclusion.forbiddenActions,
            false,
            input.goalHash
          )
        },
        parsed.constraints.length > 0 || parsed.select !== undefined ? "compositional" : "exact",
        ["search_catalog", ...grounded.intents],
        trace
      );
    }
    if (hasStructuredFilter) {
      const itemConstraints = extractDescriptorConstraints(parsed, true);
      const select = buildSelection(parsed, true);
      trace.push("frame:search_catalog(constrained)");
      return finalizeGoal(
        {
          id: "english.search_catalog",
          kind: "achieve_facts",
          facts: [clause(atom("view_state", lit("search_results")))],
          ...(itemConstraints.length > 0 ? { constraints: itemConstraints } : {}),
          ...(select !== undefined ? { select } : {}),
          ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
        },
        "compositional",
        ["search_catalog", ...grounded.intents],
        trace
      );
    }
    return {
      ok: false,
      code: "ambiguous",
      reason: "Search instruction lacks a concrete query phrase or structured filter constraints.",
      unresolvedPhrases: buildUnresolvedPhrases(parsed, primaryText)
    };
  }

  // Standalone dismiss overlay / notice / modal (only when no downstream workflow intent matched).
  if (P.dismissVerb.test(primaryText) && P.overlayNoun.test(primaryText)) {
    trace.push("frame:dismiss_overlay");
    return finalizeGoal(
      {
        id: "english.dismiss_overlay",
        kind: "achieve_facts",
        facts: [clause(atom("overlay_dismissed", lit(true)))],
        ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, false, input.goalHash)
      },
      "exact",
      ["dismiss_overlay", ...grounded.intents],
      trace
    );
  }

  // Fail closed when phrasing is ambiguous or matches no deterministic frame.
  if (grounded.intents.length > 0) {
    const primaryIntent = grounded.intents[0]!;
    if (isLastingIntent(primaryIntent) && parsed.itemPhrase !== undefined && !isGenericTargetNoun(parsed.itemPhrase)) {
      trace.push(`frame:lexicon_fallback(${primaryIntent})`);
      return finalizeGoal(
        {
          id: `english.${primaryIntent}`,
          kind: "achieve_facts",
          facts: [clause(atom("workflow_status", lit("completed")))],
          ...attachCommonTail(parsed.inputBindings, exclusion.forbiddenActions, true, input.goalHash)
        },
        "compositional",
        grounded.intents,
        trace
      );
    }
    return {
      ok: false,
      code: "ambiguous",
      reason: `Recognized intent(s) [${grounded.intents.join(", ")}] but instruction lacked sufficient target or constraint specificity.`,
      unresolvedPhrases: buildUnresolvedPhrases(parsed, primaryText)
    };
  }

  return {
    ok: false,
    code: "unsupported_intent",
    reason: "Instruction did not match any supported deterministic workflow intent frame or lexicon concept.",
    unresolvedPhrases: buildUnresolvedPhrases(parsed, primaryText)
  };
}

/**
 * Provider-backed plain-English goal compiler querying a live `KBQueryProvider`
 * (e.g., `.fluxiq/models/global-model.fxkm` via `createFxkmKbQueryProvider`) for token-matched
 * lexicon entries and taxonomy closures before invoking `compilePlainEnglishGoal`.
 */
export async function compilePlainEnglishGoalAsync(
  input: PlainEnglishGoalAsyncCompileInput
): Promise<PlainEnglishGoalCompileResult> {
  const normalized = normalizeGoalText(input.text);
  if (normalized.length === 0 || !/[a-z0-9]/iu.test(normalized)) {
    return { ok: false, code: "empty", reason: "Instruction is empty or contains no actionable words.", unresolvedPhrases: [] };
  }

  const maxAdvisoryFacts = input.budget?.maxAdvisoryFacts ?? 0;
  const maxActivationHops = input.budget?.maxActivationHops ?? 0;
  const maxAdvisorySeeds = input.budget?.maxAdvisorySeeds;
  const budget = {
    maxAdvisoryFacts,
    maxActivationHops,
    ...(maxAdvisorySeeds !== undefined ? { maxAdvisorySeeds } : {})
  };

  const slice = await input.kbProvider.materializeWorkingSet({
    environment: input.environment ?? DEFAULT_PROBE_ENVIRONMENT,
    viewNodeTexts: [{ nodeId: "goal", attribute: "text", text: normalized }],
    offeredActions: [],
    viewContextValues: [],
    goal: { id: "goal-compiler.probe", kind: "achieve_facts", facts: [clause(atom("workflow_status", lit("completed")))] },
    budget
  });

  return compilePlainEnglishGoal({
    text: input.text,
    kb: slice.kb,
    ...(input.inputValues !== undefined ? { inputValues: input.inputValues } : {}),
    ...(input.goalHash !== undefined ? { goalHash: input.goalHash } : {})
  });
}
