import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  GoalConstraint,
  GoalSelection,
  GoalSpec
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import { normalizeGoalText } from "./cache-key.ts";

const PURCHASE_VERB_RE = /\b(buy|order|purchase|acquire|checkout)\b/iu;
const SUBMIT_VERB_RE = /\b(submit|complete|fill|send)\b/iu;
const FORM_NOUN_RE = /\b(form|request|intake|application|submission|dispatch)\b/iu;
const EXTRACT_VERB_RE = /\b(extract|list|collect|read|fetch|export|gather)\b/iu;
const RECORD_NOUN_RE =
  /\b(records?|items?|entries|entry|rows?|listings?|directory|catalog|incidents?|data)\b/iu;
const RESTRICTED_VERB_RE = /\b(open|access|unlock|verify)\b/iu;
const RESTRICTED_NOUN_RE = /\b(restricted|protected|verified|dossier|ledger|report|portal)\b/iu;
const AVAILABLE_RE = /\b(available|in\s+stock)\b/iu;
const CHEAPEST_RE = /\b(cheapest|lowest\s+price|least\s+expensive)\b/iu;
const MOST_EXPENSIVE_RE = /\b(most\s+expensive|highest\s+price)\b/iu;
const HIGHEST_RATED_RE = /\b(highest\s+rated|best\s+rated|top\s+rated)\b/iu;
const PRICE_CEILING_RE = /\b(?:under|below|at\s+most|max(?:imum)?\s+price)\s+\$?(\d+(?:\.\d+)?)\b/iu;
const LIMIT_COUNT_RE =
  /\b(?:top|first|find\s+the|list\s+the|extract\s+the|buy\s+the|order\s+the)\s+(\d+)\b|\b(\d+)\s+(?:cheapest|highest\s+rated|most\s+expensive|records?|items?|listings?)\b/iu;
const PLACEHOLDER_RE = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/gu;
const EXPLICIT_FIELDS_RE = /\b(?:with\s+fields?|fields?:|containing|including)\s+([a-zA-Z0-9_,\s]+)$/iu;

const DEFAULT_EXTRACTION_FIELDS: readonly string[] = ["id", "label", "status", "category"];
const GENERIC_ITEM_WORDS = new Set(["item", "items", "product", "products", "one", "thing"]);

export type GrammarGoalCompileInput = {
  readonly goal: string;
  readonly goalHash?: string;
  readonly inputValues?: Readonly<Record<string, JsonValue>>;
};

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function variableTerm(name: string, valueType?: string): FactTerm {
  return valueType !== undefined
    ? { kind: "variable", name, valueType }
    : { kind: "variable", name };
}

function factAtom(predicate: string, ...args: FactTerm[]): FactAtom {
  return { predicate, args };
}

function clause(atom: FactAtom): ConditionClause {
  return { atom };
}

function extractPlaceholders(goal: string): readonly string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of goal.matchAll(PLACEHOLDER_RE)) {
    const name = match[1];
    if (name !== undefined && !seen.has(name)) {
      seen.add(name);
      found.push(name);
    }
  }
  return found;
}

function extractLimit(goal: string): number | undefined {
  const match = LIMIT_COUNT_RE.exec(goal);
  if (match === null) return undefined;
  const raw = match[1] ?? match[2];
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function extractSelection(goal: string): GoalSelection | undefined {
  const limit = extractLimit(goal);
  if (CHEAPEST_RE.test(goal)) {
    return {
      targetVar: "item",
      orderBy: "price",
      direction: "asc",
      ...(limit !== undefined ? { limit } : {})
    };
  }
  if (MOST_EXPENSIVE_RE.test(goal)) {
    return {
      targetVar: "item",
      orderBy: "price",
      direction: "desc",
      ...(limit !== undefined ? { limit } : {})
    };
  }
  if (HIGHEST_RATED_RE.test(goal)) {
    return {
      targetVar: "item",
      orderBy: "rating",
      direction: "desc",
      ...(limit !== undefined ? { limit } : {})
    };
  }
  if (limit !== undefined) {
    return {
      targetVar: "item",
      limit
    };
  }
  return undefined;
}

function extractPriceCeiling(goal: string): GoalConstraint | undefined {
  const match = PRICE_CEILING_RE.exec(goal);
  const raw = match?.[1];
  if (raw === undefined) return undefined;
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return undefined;
  return {
    field: "price",
    operator: "lte",
    value: literalTerm(value)
  };
}

function extractPurchaseTargetPhrase(goal: string): string | undefined {
  const stripped = goal
    .replace(/[.!?]+$/u, "")
    .replace(PRICE_CEILING_RE, "")
    .replace(PURCHASE_VERB_RE, "")
    .replace(CHEAPEST_RE, "")
    .replace(MOST_EXPENSIVE_RE, "")
    .replace(HIGHEST_RATED_RE, "")
    .replace(AVAILABLE_RE, "")
    .replace(/\b(the|a|an|that|is|are|for|me|please|top|first|\d+)\b/giu, " ")
    .replace(/\s+/gu, " ")
    .trim();

  if (stripped.length === 0) return undefined;
  if (GENERIC_ITEM_WORDS.has(stripped.toLowerCase())) return undefined;
  return stripped.toLowerCase();
}

function extractExplicitFields(goal: string): string[] | undefined {
  const cleaned = goal.replace(/[.!?]+$/u, "").trim();
  const match = EXPLICIT_FIELDS_RE.exec(cleaned);
  const rawList = match?.[1];
  if (rawList === undefined) return undefined;

  const fields = rawList
    .split(/\s*(?:,|\band\b)\s*/iu)
    .map((entry) => entry.trim().toLowerCase().replace(/\s+/gu, "_"))
    .filter((entry) => /^[a-z][a-z0-9_]*$/u.test(entry));

  if (fields.length === 0) return undefined;
  return [...new Set(fields)];
}

function buildInputBindings(
  inputValues?: Readonly<Record<string, JsonValue>>
): Record<string, JsonValue> | undefined {
  if (inputValues === undefined) return undefined;
  const keys = Object.keys(inputValues);
  if (keys.length === 0) return undefined;
  return { ...inputValues };
}

/**
 * Deterministic zero-LLM grammar compiler recognizing common structured task phrasing:
 * - purchase/order/buy (cheapest/highest-rated, available/in-stock, price ceiling, `{item}`)
 * - extract/list/collect records (with optional field lists, availability, and ordering)
 * - submit/fill/complete forms or intake/dispatch requests
 * - open/access/verify restricted or protected records/dossiers/ledgers
 *
 * Returns `undefined` when phrasing does not match a known deterministic grammar form.
 */
export function compileGoalWithGrammar(input: GrammarGoalCompileInput): GoalSpec | undefined {
  const normalized = normalizeGoalText(input.goal);
  if (normalized.length === 0) return undefined;

  const placeholders = extractPlaceholders(normalized);
  const inputBindings = buildInputBindings(input.inputValues);
  const commonTail = {
    ...(inputBindings !== undefined ? { inputBindings } : {}),
    ...(input.goalHash !== undefined ? { sourceTextHash: input.goalHash } : {})
  };

  if (PURCHASE_VERB_RE.test(normalized)) {
    const constraints: GoalConstraint[] = [];
    if (AVAILABLE_RE.test(normalized)) {
      constraints.push({
        field: "available",
        operator: "eq",
        value: literalTerm(true)
      });
    }
    const priceCeiling = extractPriceCeiling(normalized);
    if (priceCeiling !== undefined) {
      constraints.push(priceCeiling);
    }
    const firstPlaceholder = placeholders[0];
    if (firstPlaceholder !== undefined) {
      constraints.push({
        field: "item",
        operator: "matches_concept",
        value: variableTerm(firstPlaceholder)
      });
    } else {
      const targetPhrase = extractPurchaseTargetPhrase(normalized);
      if (targetPhrase !== undefined) {
        constraints.push({
          field: "item",
          operator: "matches_concept",
          value: literalTerm(targetPhrase)
        });
      }
    }

    const select = extractSelection(normalized);
    return {
      id: "grammar.purchase_item",
      kind: "achieve_facts",
      facts: [clause(factAtom("workflow_status", literalTerm("completed")))],
      ...(constraints.length > 0 ? { constraints } : {}),
      ...(select !== undefined ? { select } : {}),
      ...commonTail
    };
  }

  if (EXTRACT_VERB_RE.test(normalized) && RECORD_NOUN_RE.test(normalized)) {
    const fields = extractExplicitFields(normalized) ?? [...DEFAULT_EXTRACTION_FIELDS];
    const constraints: GoalConstraint[] = [];
    if (AVAILABLE_RE.test(normalized)) {
      constraints.push({
        field: "available",
        operator: "eq",
        value: literalTerm(true)
      });
    }
    const priceCeiling = extractPriceCeiling(normalized);
    if (priceCeiling !== undefined) {
      constraints.push(priceCeiling);
    }
    const select = extractSelection(normalized);

    return {
      id: "grammar.extract_records",
      kind: "extract_data",
      fields,
      ...(constraints.length > 0 ? { constraints } : {}),
      ...(select !== undefined ? { select } : {}),
      ...commonTail
    };
  }

  if (SUBMIT_VERB_RE.test(normalized) && FORM_NOUN_RE.test(normalized)) {
    return {
      id: "grammar.submit_form",
      kind: "achieve_facts",
      facts: [
        clause(
          factAtom(
            "node_attr",
            variableTerm("banner", "nodeId"),
            literalTerm("status"),
            literalTerm("confirmed")
          )
        )
      ],
      ...commonTail
    };
  }

  if (RESTRICTED_VERB_RE.test(normalized) && RESTRICTED_NOUN_RE.test(normalized)) {
    return {
      id: "grammar.open_verified_record",
      kind: "achieve_facts",
      facts: [
        clause(
          factAtom(
            "node_attr",
            variableTerm("summary", "nodeId"),
            literalTerm("status"),
            literalTerm("verified")
          )
        )
      ],
      ...commonTail
    };
  }

  return undefined;
}
