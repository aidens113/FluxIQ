import type {
  ConceptLexiconEntry,
  FactTerm,
  GoalConstraint,
  GoalFilterExpr,
  GoalFilterPredicate
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  extractCurrencies,
  extractCurrencyCodes,
  extractIsoDates,
  extractRatings,
  parseFormattedNumber
} from "../grounding/index.ts";
import { extractLeadingSiteFraming, type TextRange } from "./clause-splitter.ts";
import { buildExtractionPolicy, parseExtractionDirectives } from "./extraction-parser.ts";
import { parseFilterExpressions } from "./filter-parser.ts";
import { stripExpandedSearchClause } from "./syntax-coverage.ts";
import type { ParsedGoalConstraints } from "./types.ts";

/** Split result separating positive goal instructions from trailing safety exclusion clauses. */
export type ExclusionSplitResult = {
  readonly primaryText: string;
  readonly exclusionClauses: readonly string[];
  readonly forbiddenActions: readonly string[];
  readonly trace: readonly string[];
};

const EXCLUSION_SPLIT_RE =
  /(?:,\s*|\s+)(?:but\s+(?:please\s+)?(?:do\s+not|don't|never)|and\s+(?:please\s+)?(?:do\s+not|don't|never)|(?:do\s+not|don't|never)(?=\s+(?:place|complete|confirm|finalize|commit|checkout|check\s+out|pay|buy|purchase|submit|delete|remove|erase|publish|post|send|charge|transfer|cancel)\b)|without\s+(?:actually\s+)?(?=(?:plac(?:e|ing)|confirm(?:ing)?|complet(?:e|ing)|finaliz(?:e|ing)|commit(?:ting)?|check(?:ing)?\s*out|checkout|pay(?:ing)?|charg(?:e|ing)|delet(?:e|ing)|remov(?:e|ing)|eras(?:e|ing)|destroy(?:ing)?|wip(?:e|ing)|publish(?:ing)?|post(?:ing)?|deploy(?:ing)?|go(?:ing)?\s+live|submitt?(?:ing)?|send(?:ing)?|buy(?:ing)?|purchas(?:e|ing)|order(?:ing)?|cancel(?:l?ing)?)\b)|stop\s+(?:before|short\s+of)\s+|except\s+(?:do\s+not|don't)\s+)(.+)$/iu;

const FORBIDDEN_ACTION_RULES: readonly (readonly [string, RegExp])[] = [
  ["confirm_order", /\b(?:plac(?:e|ing)|confirm(?:ing)?|complet(?:e|ing)|finaliz(?:e|ing)|commit(?:ting)?)\s+(?:the\s+|my\s+|this\s+|an?\s+)?(?:order|purchase|transaction|payment)\b|\b(?:check(?:ing)?\s*out|checkout|pay(?:ing)?(?:\s+now)?|charg(?:e|ing))\b/iu],
  ["delete_resource", /\b(?:delet(?:e|ing)|remov(?:e|ing)|eras(?:e|ing)|destroy(?:ing)?|wip(?:e|ing))\b/iu],
  ["publish_content", /\b(?:publish(?:ing)?|post(?:ing)?|deploy(?:ing)?|go(?:ing)?\s+live)\b/iu],
  ["submit_form", /\b(?:submitt?(?:ing)?|send(?:ing)?)\b/iu],
  ["purchase_item", /\b(?:buy(?:ing)?|purchas(?:e|ing)|order(?:ing)?)\b/iu],
  ["cancel_resource", /\bcancel(?:l?ing)?\b/iu]
];

const PLACEHOLDER_RE = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/gu;

const CURRENCY_TOKEN_SRC =
  "(?:[$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?|(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|NZD|INR)\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:,\\d{3})*(?:\\.\\d+)?\\s*(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|NZD|INR)|\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:\\s*(?:dollars?|euros?|pounds?))?)";

// Never match a numeric bound followed by any metric/count/unit noun (only currency or bare number).
const NON_PRICE_FOLLOW_LOOKAHEAD = "(?![\\d.,]|\\s*[%★+]|\\s*\\/\\s*(?:5|10|100))";
const PRICE_TRAILING_OK_LOOKAHEAD =
  "(?=\\s*(?:$|[,;.!?)]|(?:and|or|then|that|which|with|in|from|for|to|as|without|but|if|sorted|sort|ordered|order|under|below|over|above|between|at|rating|rated|not|size|color|colour|qty|quantity|on|after|before|including|excluding)\\b))";

const MONETARY_FIELD_SRC = "(?:(?:monthly|annual|yearly|base|total)\\s+)?(?:price|cost|salary|compensation|pay|wage|rent|bid|fee)";
const MONETARY_NAME_RE = /\b(salary|compensation|pay|wage|rent|bid|fee)\b/iu;
const monetaryFieldOf = (raw: string): string => MONETARY_NAME_RE.exec(raw)?.[1]?.toLowerCase() ?? "price";

const PRICE_RANGE_RE = new RegExp(
  `\\b(?:(?:that\\s+(?:shows?|displays?|has|have)\\s+(?:a\\s+)?)?(?:priced|costing|${MONETARY_FIELD_SRC})\\s+)?(?:between|from)\\s+(${CURRENCY_TOKEN_SRC})\\s+(?:and|to|through|-)\\s+(${CURRENCY_TOKEN_SRC})(?:\\s*\\(?\\s*inclusive\\s*\\)?)?\\b|(?<![\\w$€£¥])([$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s*(?:-|to)\\s*([$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\b`,
  "giu"
);

const PRICE_LEAD_SRC = `(?:(?:priced|costing|whose\\s+(?:[a-z]+\\s+){0,3}cost\\s+is)\\s+|${MONETARY_FIELD_SRC}(?:\\s+is)?\\s+)?`;

const PRICE_EXPLICIT_TOKEN_SRC =
  "(?:[$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?|(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|NZD|INR)\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:,\\d{3})*(?:\\.\\d+)?\\s*(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|NZD|INR|dollars?|euros?|pounds?))";

const PRICE_LTE_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b${PRICE_LEAD_SRC}(?:under|below|at\\s+most|no\\s+more\\s+than|up\\s+to|within|budget(?:\\s+of)?|max(?:imum)?(?:\\s+price)?(?:\\s+of)?)\\s+|(?:\\b${MONETARY_FIELD_SRC}\\s*)?<=\\s*)(?:(${PRICE_EXPLICIT_TOKEN_SRC})|(\\d+(?:,\\d{3})*(?:\\.\\d+)?)${NON_PRICE_FOLLOW_LOOKAHEAD}${PRICE_TRAILING_OK_LOOKAHEAD})`,
  "giu"
);

const PRICE_LT_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b${PRICE_LEAD_SRC}(?:strictly\\s+under|less\\s+than|cheaper\\s+than)\\s+|(?:\\b${MONETARY_FIELD_SRC}\\s*)?(?<![<>])<(?!=)\\s*)(?:(${PRICE_EXPLICIT_TOKEN_SRC})|(\\d+(?:,\\d{3})*(?:\\.\\d+)?)${NON_PRICE_FOLLOW_LOOKAHEAD}${PRICE_TRAILING_OK_LOOKAHEAD})`,
  "giu"
);

const PRICE_GTE_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b${PRICE_LEAD_SRC}(?:at\\s+least|no\\s+less\\s+than|starting\\s+at|min(?:imum)?(?:\\s+price)?(?:\\s+of)?)\\s+|(?:\\b${MONETARY_FIELD_SRC}\\s*)?>=\\s*)(?:(${PRICE_EXPLICIT_TOKEN_SRC})|(\\d+(?:,\\d{3})*(?:\\.\\d+)?)${NON_PRICE_FOLLOW_LOOKAHEAD}${PRICE_TRAILING_OK_LOOKAHEAD})`,
  "giu"
);

const PRICE_GT_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b${PRICE_LEAD_SRC}(?:over|above|more\\s+than|greater\\s+than)\\s+|(?:\\b${MONETARY_FIELD_SRC}\\s*)?(?<![<>])>(?!=)\\s*)(?:(${PRICE_EXPLICIT_TOKEN_SRC})|(\\d+(?:,\\d{3})*(?:\\.\\d+)?)${NON_PRICE_FOLLOW_LOOKAHEAD}${PRICE_TRAILING_OK_LOOKAHEAD})`,
  "giu"
);

const PRICE_EQ_RE = new RegExp(
  `(?<!rating\\s)(?<!rated\\s)\\b(?:priced\\s+at|${MONETARY_FIELD_SRC}\\s*(?:is|=|of))\\s+(${CURRENCY_TOKEN_SRC})\\b`,
  "giu"
);

const PRICE_OR_LESS_RE = new RegExp(`(?:priced\\s+at\\s+)?(${PRICE_EXPLICIT_TOKEN_SRC})\\s+or\\s+(?:less|under|below)\\b`, "giu");
const PRICE_OR_MORE_RE = new RegExp(`(?:priced\\s+at\\s+)?(${PRICE_EXPLICIT_TOKEN_SRC})\\s+or\\s+(?:more|above|higher)\\b`, "giu");

const RATING_PREFIX_SRC = "(?:(?:company|employer|seller|store|host|driver|product|user|average|avg|overall)\\s+)?";
const RATING_RANGE_RE = new RegExp(`\\b${RATING_PREFIX_SRC}(?:rating|rated)\\s+(?:between|from)\\s+(\\d+(?:\\.\\d+)?)\\s+(?:and|to)\\s+(\\d+(?:\\.\\d+)?)(?:\\s*(?:stars?|\\/\\s*5))?\\b`, "giu");
const RATING_GTE_RE = new RegExp(`\\b(?:${RATING_PREFIX_SRC}rating\\s*(?:>=|at\\s+least|of\\s+at\\s+least|min(?:imum)?(?:\\s+of)?)|rated\\s+(?:at\\s+least|>=)?|min(?:imum)?\\s+${RATING_PREFIX_SRC}rating(?:\\s+of)?)\\s*(\\d+(?:\\.\\d+)?)(?:\\s*(?:\\/\\s*(?:5|10)|stars?|or\\s+(?:higher|more|above)))?\\b|\\b([0-5](?:\\.\\d+)?)\\s*(?:\\+\\s*stars?|stars?\\s+or\\s+(?:higher|more|above)|out\\s+of\\s+5\\s+or\\s+higher)\\b|\\bat\\s+least\\s+([0-5](?:\\.\\d+)?)\\s*(?:stars?|★|out\\s+of\\s+5)\\b`, "giu");
const RATING_GT_RE = new RegExp(`\\b(?:${RATING_PREFIX_SRC}rating\\s*>\\s*(\\d+(?:\\.\\d+)?)|rated\\s+(?:above|over|more\\s+than)\\s*(\\d+(?:\\.\\d+)?)|(?:above|over|more\\s+than)\\s+([0-5](?:\\.\\d+)?)\\s*(?:stars?|★|\\/\\s*5))\\b`, "giu");
const RATING_LTE_RE = new RegExp(`\\b(?:${RATING_PREFIX_SRC}rating\\s*(?:<=|at\\s+most|max(?:imum)?(?:\\s+of)?)|rated\\s+(?:at\\s+most|under|below|<=)|max(?:imum)?\\s+${RATING_PREFIX_SRC}rating(?:\\s+of)?)\\s*(\\d+(?:\\.\\d+)?)(?:\\s*(?:stars?|★|\\/\\s*5))?\\b|\\bat\\s+most\\s+([0-5](?:\\.\\d+)?)\\s*(?:stars?|★)\\b|\\b([0-5](?:\\.\\d+)?)\\s*stars?\\s+or\\s+(?:less|lower|below)\\b`, "giu");
const RATING_LT_RE = new RegExp(`\\b(?:${RATING_PREFIX_SRC}rating\\s*<\\s*(\\d+(?:\\.\\d+)?)|(?:below|under)\\s+([0-5](?:\\.\\d+)?)\\s*(?:stars?|★))\\b`, "giu");

const NEGATED_NEGATIVE_AVAIL_RE =
  /\b(?:not|never|no\s+longer)\s+(?:out\s+of\s+stock|sold\s+out|unavailable|discontinued|back[- ]?ordered?)\b/giu;
const NEGATIVE_AVAIL_RE =
  /\b(?:out[- ]of[- ]stock|sold[- ]out|unavailable|not\s+in\s+stock|not\s+available|no\s+stock|discontinued)\b/giu;
const POSITIVE_AVAIL_RE =
  /\b(?:in[- ]stock|available(?:\s+now|\s+today)?|ready\s+to\s+ship|in\s+supply|obtainable)\b/giu;

const QUANTITY_RE =
  /\b(?:qty|quantity)\s*(?::|=|of)?\s*(\d+)\b|\b(\d+)\s+(?:units?|copies|packs?|pieces?|pcs)\b/iu;

const EXPLICIT_ATTR_RE =
  /\b(?:in\s+(?:the\s+)?)?(category|color|colour|material|size|brand)\s*(?::|=|\s+is\s+|\s+of\s+|\s+)("[^"]+"|'[^']+'|[a-zA-Z0-9][a-zA-Z0-9_-]*)(?:\s+(?:category|department))?\b/giu;
const IN_CATEGORY_SUFFIX_RE = /\bin\s+(?:the\s+)?([a-zA-Z][a-zA-Z0-9_-]*)\s+(?:category|department)\b/giu;

const VARIANT_SIZE_ACTION_RE =
  /\b(?:add|put|pick|choose|select)\s+(?:size\s+)?(xx-?small|x-?small|extra[- ]small|small|medium|large|x-?large|xx-?large|extra[- ]large|xxl|xl|xs|sm|md|lg|[sml])\s+(?:one\s+)?(?:to\s+(?:my\s+|the\s+)?(?:cart|bag|basket|order)|in\s+(?:my\s+|the\s+)?(?:cart|bag|basket))/iu;

const EMAIL_BINDING_RE = /\b(?:email(?:\s+address)?\s*(?::|=|\s+to\s+|\s+)?)([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/iu;
const PHONE_BINDING_RE = /\b(?:phone|telephone|tel|mobile)(?:\s+number)?\s*(?::|=|\s+is\s+|\s+)(\+?[0-9][0-9\s()-]{5,}[0-9])\b/iu;

const SEARCH_QUOTED_RE =
  /\b(?:search(?:\s+[a-zA-Z0-9.-]{1,24})?\s+for|search(?:\s+for)?|look\s*up|lookup|query)\s+(?:"([^"]+)"|'([^']+)')/iu;
const SEARCH_UNQUOTED_RE =
  /\b(?:search(?:\s+[a-zA-Z0-9.-]{1,24})?\s+for|search(?:\s+for)?|look\s*up|lookup|query)\s+([a-zA-Z0-9][a-zA-Z0-9\s&+'/-]*?)(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|\bunder\b|\bbelow\b|\bover\b|\babove\b|\bwith\b|\bsort(?:ed)?\b|\border(?:ed)?\b|\bfilter\b|\bwhere\b|\bwhose\b|\bfrom\b|\bacross\b|\bin\s+stock\b|\bthat\b|$))/iu;

const TYPE_QUOTED_RE =
  /\b(?:type|enter|input|write)\s+(?:"([^"]+)"|'([^']+)')(?:\s+in(?:to)?\s+(?:the\s+)?([a-zA-Z0-9_ -]+?))?(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|$))/iu;

const QUOTED_FIELD_RE =
  /\b(name|full\s+name|username|requester|department|notes?|plan|tier|role|option|title|subject|message|comment|address|city|country|company|organization|zip|postal|code|region|passcode|status)\s*(?::|=|\s+as\s+|\s+to\s+|\s+)(?:"([^"]+)"|'([^']+)')/giu;

const SELECT_OPTION_RE =
  /\b(?:select|choose|pick|set)\s+(?:the\s+)?(plan|tier|role|option|method|country|region|shipping|status|size|color|colour)\s*(?::|=|\s+to\s+|\s+as\s+|\s+)(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9][a-zA-Z0-9_-]*))/giu;

const UNQUOTED_FIELD_STOP =
  "(?:,|;|\\.|!|\\?|\\band\\b|\\bthen\\b|\\bchoose\\b|\\bselect\\b|\\bpick\\b|\\baccept\\b|\\bagree\\b|\\bcheck\\b|\\btick\\b|\\bsubmit\\b|\\bsend\\b|\\bregister\\b|\\bsave\\b|\\bemail\\b|\\bphone\\b|\\bdepartment\\b|\\bnotes?\\b|\\bplan\\b|\\btier\\b|\\brole\\b|\\bname\\b|\\brequester\\b|\\bwith\\b|$)";
const UNQUOTED_FIELD_RE = new RegExp(
  `(?<!\\b(?:whose|where|which|that)\\s+)\\b(name|full\\s+name|username|requester|department|notes?|company|city|zip|postal|country|passcode)\\s*(?::|=|\\s+)([a-zA-Z0-9][a-zA-Z0-9 ._-]*?)(?=\\s*${UNQUOTED_FIELD_STOP})`,
  "giu"
);
const PREDICATE_VERB_SKIP = /^(?:starts|begins|ends|contains|mentions|includes|matches|equals|is|are|was|were|has|have|had)\b/iu;

const ACCEPT_TERMS_RE = /\b(?:accept|agree\s+to|tick|check)\s+(?:the\s+)?(?:terms(?:\s+and\s+conditions|\s+of\s+(?:service|use))?|tos)\b/iu;
const ACCEPT_PRIVACY_RE = /\b(?:accept|agree\s+to|tick|check)\s+(?:the\s+)?privacy(?:\s+policy)?\b/iu;
const SUBSCRIBE_CHECK_RE = /\b(?:opt\s+in|subscribe(?:\s+to\s+(?:updates|newsletter|emails))?|enable\s+notifications)\b/iu;

const FILTER_CLAUSE_RE = /\bfilter(?:ing|ed)?\b/iu;
const DATE_BEFORE_RE = /\bbefore\s+(\d{4}-\d{2}-\d{2})\b/giu;
const DATE_AFTER_RE = /\bafter\s+(\d{4}-\d{2}-\d{2})\b/giu;
const DATE_ON_RE = /\bon\s+(\d{4}-\d{2}-\d{2})\b/giu;

const COLOR_WORDS = new Set(["beige","black","blue","brass","bronze","brown","copper","cream","gold","gray","green","grey","ivory","navy","orange","pink","purple","red","silver","teal","white","yellow"]);
const MATERIAL_WORDS = new Set(["acrylic","aluminum","aluminium","bamboo","canvas","ceramic","cotton","fleece","glass","insulated","iron","leather","linen","matte","metal","nylon","oak","plastic","porcelain","silicone","stainless","steel","stoneware","titanium","walnut","wood","wooden","wool"]);
const SIZE_ADJECTIVES = new Set(["small","medium","large","xl","xxl","xs","mini","compact","oversized"]);
const ATTRIBUTE_SKIP_VALUES = new Set(["the","a","an","to","in","on","of","for","and","or","is","are","with","that","this","it","my","your","from","by","as","into"]);
const DESCRIPTOR_STOP_WORDS = new Set(["a","an","the","my","your","our","their","this","that","these","those","it","them","one","ones","item","items","product","products","thing","things","something","anything","good","nice","best","top","first","all","any","some","in","on","at","of","to","for","from","by","with","under","below","over","above","most","least","between","and","or","is","are","be","being","was","were","has","have","had","then","also","please","me","us","out","stock","available","unavailable","sold","ready","ship","price","priced","cost","rating","rated","star","stars","sort","sorted","order","ordered","filter","filtered","asc","ascending","desc","descending","low","high","cheapest","expensive","highest","lowest","cart","bag","basket","tote","add","put","buy","purchase","find","pick","choose","select","grab","get","search","look","up","query","category","department","color","colour","material","size","brand","quantity","qty","usd","eur","gbp","cad","aud","jpy","chf","nzd","inr","dollars","euros","pounds","less","more","than","not","no","never","only","new","now","today"]);

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

function normalizeFieldKey(raw: string): string {
  const lower = raw.trim().toLowerCase().replace(/\s+/gu, "_");
  if (lower === "colour") return "color";
  if (lower === "full_name") return "name";
  if (lower === "tos") return "acceptTerms";
  if (lower === "note") return "notes";
  if (lower === "postal") return "zip";
  if (lower === "tel" || lower === "telephone" || lower === "mobile") return "phone";
  return lower;
}

const SINGLE_AMOUNT_RE = /(\d+(?:,\d{3})*(?:\.\d+)?)([kKmMbBtT])?/u;

function parseSingleAmount(rawToken: string, currencyCodes: readonly string[]): number | undefined {
  const trimmed = rawToken.trim();
  const currencies = extractCurrencies(trimmed, currencyCodes);
  if (currencies[0] !== undefined && currencies[0].raw.trim() === trimmed) return currencies[0].amount;
  const numMatch = SINGLE_AMOUNT_RE.exec(trimmed);
  if (numMatch?.[1] !== undefined) {
    const parsed = parseFormattedNumber(numMatch[1], numMatch[2]);
    if (Number.isFinite(parsed)) return parsed;
  }
  const plain = Number.parseFloat(trimmed.replace(/,/gu, ""));
  return Number.isFinite(plain) ? plain : undefined;
}

function detectCurrencyCode(rawToken: string, currencyCodes: readonly string[]): string | undefined {
  return extractCurrencies(rawToken, currencyCodes)[0]?.currency;
}

function extractPlaceholders(text: string): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const name = match[1];
    if (name !== undefined && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

/** Splits trailing safety/negative exclusion clauses so negated verbs never become primary goals. */
export function extractExclusionClauses(text: string): ExclusionSplitResult {
  const match = EXCLUSION_SPLIT_RE.exec(text);
  if (match === null || match[1] === undefined) {
    return { primaryText: text.trim(), exclusionClauses: [], forbiddenActions: [], trace: [] };
  }

  const exclusionBody = match[1].trim();
  const primaryText = text.slice(0, match.index).trim().replace(/[,;]+$/u, "").trim();
  const forbidden: string[] = [];
  const trace: string[] = [];

  for (const [concept, pattern] of FORBIDDEN_ACTION_RULES) {
    if (pattern.test(exclusionBody)) {
      forbidden.push(concept);
      trace.push(`safety:forbid=${concept}`);
    }
  }

  if (forbidden.length === 0) {
    trace.push(`safety:exclusion_clause=${exclusionBody}`);
  }

  return {
    primaryText: primaryText.length > 0 ? primaryText : text.trim(),
    exclusionClauses: [exclusionBody],
    forbiddenActions: [...new Set(forbidden)],
    trace
  };
}

function checkNumericBoundsContradiction(
  field: string,
  constraints: readonly GoalConstraint[],
  contradictions: string[]
): void {
  let lower: { readonly value: number; readonly inclusive: boolean } | undefined;
  let upper: { readonly value: number; readonly inclusive: boolean } | undefined;
  let exact: number | undefined;

  for (const entry of constraints) {
    if (entry.field !== field || entry.value.kind !== "literal" || typeof entry.value.value !== "number") {
      continue;
    }
    const val = entry.value.value;
    if (entry.operator === "eq") {
      if (exact !== undefined && exact !== val) {
        contradictions.push(`Conflicting exact ${field} values: ${String(exact)} and ${String(val)}.`);
      }
      exact = val;
    } else if (entry.operator === "gte") {
      if (lower === undefined || val > lower.value || (val === lower.value && lower.inclusive)) {
        lower = { value: val, inclusive: true };
      }
    } else if (entry.operator === "gt") {
      if (lower === undefined || val > lower.value || (val === lower.value && lower.inclusive)) {
        lower = { value: val, inclusive: false };
      }
    } else if (entry.operator === "lte") {
      if (upper === undefined || val < upper.value || (val === upper.value && upper.inclusive)) {
        upper = { value: val, inclusive: true };
      }
    } else if (entry.operator === "lt") {
      if (upper === undefined || val < upper.value || (val === upper.value && upper.inclusive)) {
        upper = { value: val, inclusive: false };
      }
    }
  }

  if (lower !== undefined && upper !== undefined) {
    if (lower.value > upper.value || (lower.value === upper.value && (!lower.inclusive || !upper.inclusive))) {
      contradictions.push(
        `Contradictory ${field} bounds: cannot satisfy ${lower.inclusive ? ">=" : ">"} ${String(lower.value)} and ${upper.inclusive ? "<=" : "<"} ${String(upper.value)}.`
      );
    }
  }
  if (exact !== undefined) {
    if (lower !== undefined && (exact < lower.value || (exact === lower.value && !lower.inclusive))) {
      contradictions.push(`Contradictory ${field} bounds: exact ${String(exact)} violates lower bound ${String(lower.value)}.`);
    }
    if (upper !== undefined && (exact > upper.value || (exact === upper.value && !upper.inclusive))) {
      contradictions.push(`Contradictory ${field} bounds: exact ${String(exact)} violates upper bound ${String(upper.value)}.`);
    }
  }
}

function checkAttributeEqContradictions(
  constraints: readonly GoalConstraint[],
  contradictions: string[]
): void {
  const eqByField = new Map<string, Set<string>>();
  for (const entry of constraints) {
    if (entry.operator !== "eq" || entry.value.kind !== "literal") continue;
    if (typeof entry.value.value === "number") continue;
    const seen = eqByField.get(entry.field) ?? new Set<string>();
    seen.add(String(entry.value.value));
    eqByField.set(entry.field, seen);
  }
  for (const [field, values] of eqByField.entries()) {
    if (values.size > 1) {
      contradictions.push(`Conflicting ${field} constraints: ${[...values].join(" vs ")}.`);
    }
  }
}

function extractTargetItemDescriptors(
  cleanedText: string,
  excludedWords: ReadonlySet<string>
): { readonly itemPhrase?: string; readonly descriptors: readonly string[] } {
  const tokens = cleanedText
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/gu, " ")
    .split(/\s+/u)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length > 1 && !/^\d+$/u.test(tok));

  const descriptors: string[] = [];
  const headTokens: string[] = [];
  for (const token of tokens) {
    if (DESCRIPTOR_STOP_WORDS.has(token) || excludedWords.has(token)) continue;
    if (COLOR_WORDS.has(token) || MATERIAL_WORDS.has(token) || SIZE_ADJECTIVES.has(token)) {
      if (!descriptors.includes(token)) descriptors.push(token);
      continue;
    }
    if (!headTokens.includes(token)) headTokens.push(token);
  }

  const itemPhrase = headTokens.length > 0 ? headTokens.join(" ") : undefined;
  return { ...(itemPhrase !== undefined ? { itemPhrase } : {}), descriptors };
}

function buildResidualText(source: string, ranges: readonly TextRange[]): string {
  const chars = [...source];
  for (const [start, end] of ranges) {
    const lo = Math.max(0, start);
    const hi = Math.min(chars.length, end);
    for (let idx = lo; idx < hi; idx += 1) chars[idx] = " ";
  }
  return chars.join("");
}

/** Deterministically extracts constraints, filter ASTs, extraction policies, bindings, fields, and contradictions. */
export function parseGoalConstraints(
  primaryText: string,
  options: {
    readonly lexicon?: readonly ConceptLexiconEntry[];
    readonly forbiddenActions?: readonly string[];
    readonly initialInputValues?: Readonly<Record<string, JsonValue>>;
  } = {}
): ParsedGoalConstraints {
  const currencyCodes = options.lexicon !== undefined ? extractCurrencyCodes(options.lexicon) : [];
  const constraints: GoalConstraint[] = [];
  const filterAtoms: GoalFilterExpr[] = [];
  const inputBindings: Record<string, JsonValue> = { ...(options.initialInputValues ?? {}) };
  const contradictions: string[] = [];
  const trace: string[] = [];
  const consumedSpans: string[] = [];
  const consumedRanges: TextRange[] = [];
  const seenConstraintKeys = new Set<string>();
  const excludedDescriptorWords = new Set<string>();

  const isClaimed = (start: number, end: number): boolean =>
    consumedRanges.some((r) => rangesOverlap(r, [start, end]));

  const claim = (start: number, end: number, spanText?: string): void => {
    if (end <= start) return;
    consumedRanges.push([start, end]);
    const raw = (spanText ?? primaryText.slice(start, end)).trim();
    if (raw.length > 0) consumedSpans.push(raw);
  };

  const pushConstraint = (constraint: GoalConstraint, label?: string, addToFilter = true): void => {
    const valKey = constraint.value.kind === "literal"
      ? String(constraint.value.value)
      : constraint.value.kind === "variable"
        ? `?${constraint.value.name}`
        : `#${constraint.value.nodeId}`;
    const key = `${constraint.field}:${constraint.operator}:${valKey}`;
    if (seenConstraintKeys.has(key)) return;
    seenConstraintKeys.add(key);
    constraints.push(constraint);
    if (addToFilter) {
      const inferredKind =
        constraint.valueKind ??
        (constraint.field === "date"
          ? "date"
          : constraint.value.kind === "literal" && typeof constraint.value.value === "number"
            ? "number"
            : undefined);
      const pred: GoalFilterPredicate = {
        kind: "predicate",
        field: constraint.field,
        operator: constraint.operator,
        value: constraint.value,
        ...(constraint.targetFields !== undefined ? { targetFields: constraint.targetFields } : {}),
        ...(constraint.unit !== undefined ? { unit: constraint.unit } : {}),
        ...(inferredKind !== undefined ? { valueKind: inferredKind } : {})
      };
      filterAtoms.push(pred);
    }
    trace.push(label ?? `constraint:${constraint.field} ${constraint.operator} ${valKey}`);
  };

  const placeholders = extractPlaceholders(primaryText);

  // 0. Leading site framing ("On Hacker News, ...", "On npm (npmjs.com), ...", preserving `(page 1)`).
  const siteFraming = extractLeadingSiteFraming(primaryText);
  if (siteFraming.siteHint !== undefined) {
    inputBindings.siteHint = siteFraming.siteHint;
    trace.push(`context:siteHint="${siteFraming.siteHint}"`);
    const ranges = siteFraming.consumedRanges ?? (siteFraming.consumedRange !== undefined ? [siteFraming.consumedRange] : []);
    for (const [s, e] of ranges) claim(s, e);
  }

  // 1. Extraction directives (sourceHint, fields, batchLimit, rowLimit, dedupeBy, preserveOrder, sort).
  const directives = parseExtractionDirectives(primaryText);
  for (const [s, e] of directives.consumedRanges) claim(s, e);
  contradictions.push(...directives.contradictions);
  trace.push(...directives.trace);

  // 2. Generic metric, duration, multi-field text (`OR`/`AND`), and exclusion (`NOT`) filter expressions.
  const genericFilters = parseFilterExpressions(primaryText, consumedRanges, directives.fields);
  for (const [s, e] of genericFilters.consumedRanges) claim(s, e);
  contradictions.push(...genericFilters.contradictions);
  trace.push(...genericFilters.trace);
  if (genericFilters.filterExpr !== undefined) {
    if (genericFilters.filterExpr.kind === "and") {
      filterAtoms.push(...genericFilters.filterExpr.exprs);
    } else {
      filterAtoms.push(genericFilters.filterExpr);
    }
  }
  for (const c of genericFilters.conjunctiveConstraints) {
    pushConstraint(c, undefined, false);
  }

  const hasDigit = /\d/.test(primaryText);

  // 3. Rating ranges & bounds (only 0..5 star ratings; high counts like `1,000 stars` already claimed above).
  if (hasDigit) {
    for (const match of primaryText.matchAll(RATING_RANGE_RE)) {
      const start = match.index;
      if (start === undefined || isClaimed(start, start + match[0].length)) continue;
      const low = Number.parseFloat(match[1] ?? "");
      const high = Number.parseFloat(match[2] ?? "");
      if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
      pushConstraint({ field: "rating", operator: "gte", value: literal(low) });
      pushConstraint({ field: "rating", operator: "lte", value: literal(high) });
      claim(start, start + match[0].length);
    }
    for (const [operator, pattern] of [
      ["gte", RATING_GTE_RE],
      ["gt", RATING_GT_RE],
      ["lte", RATING_LTE_RE],
      ["lt", RATING_LT_RE]
    ] as const) {
      for (const match of primaryText.matchAll(pattern)) {
        const start = match.index;
        if (start === undefined || isClaimed(start, start + match[0].length)) continue;
        const rawVal = match[1] ?? match[2] ?? match[3];
        if (rawVal === undefined) continue;
        const val = Number.parseFloat(rawVal);
        if (!Number.isFinite(val)) continue;
        pushConstraint({ field: "rating", operator, value: literal(val) });
        claim(start, start + match[0].length);
      }
    }
    const residualForRatings = buildResidualText(primaryText, consumedRanges);
    for (const rating of extractRatings(residualForRatings)) {
      const idx = residualForRatings.indexOf(rating.raw);
      if (idx < 0 || isClaimed(idx, idx + rating.raw.length)) continue;
      pushConstraint({ field: "rating", operator: "gte", value: literal(rating.value) });
      claim(idx, idx + rating.raw.length, rating.raw);
    }

    // 4. Price ranges & single-sided price bounds (never hijack metric nouns!).
    for (const match of primaryText.matchAll(PRICE_RANGE_RE)) {
      const start = match.index;
      if (start === undefined || isClaimed(start, start + match[0].length)) continue;
      const lowRaw = match[1] ?? match[3];
      const highRaw = match[2] ?? match[4];
      if (lowRaw === undefined || highRaw === undefined) continue;
      const low = parseSingleAmount(lowRaw, currencyCodes);
      const high = parseSingleAmount(highRaw, currencyCodes);
      if (low === undefined || high === undefined) continue;
      const curr = detectCurrencyCode(lowRaw, currencyCodes) ?? detectCurrencyCode(highRaw, currencyCodes);
      const field = monetaryFieldOf(match[0]);
      pushConstraint(
        { field, operator: "gte", value: literal(low) },
        `constraint:${field}>=${String(low)}${curr !== undefined ? ` ${curr}` : ""}`
      );
      pushConstraint(
        { field, operator: "lte", value: literal(high) },
        `constraint:${field}<=${String(high)}${curr !== undefined ? ` ${curr}` : ""}`
      );
      if (curr !== undefined) inputBindings.currency = curr;
      claim(start, start + match[0].length);
    }

    for (const [operator, pattern] of [
      ["lt", PRICE_LT_RE],
      ["lte", PRICE_LTE_RE],
      ["lte", PRICE_OR_LESS_RE],
      ["gt", PRICE_GT_RE],
      ["gte", PRICE_GTE_RE],
      ["gte", PRICE_OR_MORE_RE],
      ["eq", PRICE_EQ_RE]
    ] as const) {
      for (const match of primaryText.matchAll(pattern)) {
        const start = match.index;
        if (start === undefined || isClaimed(start, start + match[0].length)) continue;
        const rawAmount = match[1] ?? match[2];
        if (rawAmount === undefined) continue;
        const amount = parseSingleAmount(rawAmount, currencyCodes);
        if (amount === undefined) continue;
        const curr = detectCurrencyCode(rawAmount, currencyCodes);
        const field = monetaryFieldOf(match[0]);
        pushConstraint(
          { field, operator, value: literal(amount) },
          `constraint:${field} ${operator} ${String(amount)}${curr !== undefined ? ` ${curr}` : ""}`
        );
        if (curr !== undefined && inputBindings.currency === undefined) {
          inputBindings.currency = curr;
        }
        claim(start, start + match[0].length);
      }
    }
  }

  // 5. Availability polarity with double-negation handling.
  let sawPositiveAvail = false;
  let sawNegativeAvail = false;
  for (const match of primaryText.matchAll(NEGATED_NEGATIVE_AVAIL_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    sawPositiveAvail = true;
    claim(start, start + match[0].length);
  }
  for (const match of primaryText.matchAll(NEGATIVE_AVAIL_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    sawNegativeAvail = true;
    claim(start, start + match[0].length);
  }
  for (const match of primaryText.matchAll(POSITIVE_AVAIL_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    // Never turn UI-control availability checks ("if a sort control is available") into product stock constraints!
    const before = primaryText.slice(Math.max(0, start - 32), start);
    if (/\b(?:control|option|feature|filter|sort|button|menu|toggle|link|dropdown|tab)\s+is\s+$/iu.test(before)) {
      continue;
    }
    sawPositiveAvail = true;
    claim(start, start + match[0].length);
  }
  if (sawPositiveAvail) pushConstraint({ field: "available", operator: "eq", value: literal(true) });
  if (sawNegativeAvail) pushConstraint({ field: "available", operator: "eq", value: literal(false) });

  // 6. Quantity binding & 7. ISO dates (before / after / on).
  if (hasDigit) {
    const qtyMatch = QUANTITY_RE.exec(primaryText);
    if (qtyMatch?.index !== undefined && !isClaimed(qtyMatch.index, qtyMatch.index + qtyMatch[0].length)) {
      const parsedQty = Number.parseInt(qtyMatch[1] ?? qtyMatch[2] ?? "", 10);
      if (Number.isInteger(parsedQty) && parsedQty > 0) {
        inputBindings.quantity = parsedQty;
        trace.push(`binding:quantity=${String(parsedQty)}`);
        claim(qtyMatch.index, qtyMatch.index + qtyMatch[0].length);
      }
    }

    for (const [operator, pattern] of [
      ["lt", DATE_BEFORE_RE],
      ["gt", DATE_AFTER_RE],
      ["eq", DATE_ON_RE]
    ] as const) {
      for (const match of primaryText.matchAll(pattern)) {
        const start = match.index;
        if (start === undefined || isClaimed(start, start + match[0].length)) continue;
        const dateVal = extractIsoDates(match[1] ?? "")[0]?.isoDate;
        if (dateVal === undefined) continue;
        pushConstraint({ field: "date", operator, value: literal(dateVal) });
        claim(start, start + match[0].length);
      }
    }
  }

  // 8. Structured & quoted input bindings.
  const emailMatch = primaryText.includes("@") ? EMAIL_BINDING_RE.exec(primaryText) : null;
  if (emailMatch?.index !== undefined && emailMatch[1] !== undefined && !isClaimed(emailMatch.index, emailMatch.index + emailMatch[0].length)) {
    inputBindings.email = emailMatch[1];
    trace.push("binding:email");
    excludedDescriptorWords.add(emailMatch[1].toLowerCase());
    claim(emailMatch.index, emailMatch.index + emailMatch[0].length);
  }
  const phoneMatch = hasDigit ? PHONE_BINDING_RE.exec(primaryText) : null;
  if (phoneMatch?.index !== undefined && phoneMatch[1] !== undefined && !isClaimed(phoneMatch.index, phoneMatch.index + phoneMatch[0].length)) {
    inputBindings.phone = phoneMatch[1].trim();
    trace.push("binding:phone");
    claim(phoneMatch.index, phoneMatch.index + phoneMatch[0].length);
  }
  const expandedSearch = stripExpandedSearchClause(primaryText);
  if (expandedSearch !== undefined && !isClaimed(expandedSearch.matchStart, expandedSearch.matchEnd) && /['"]|\bsearch\s+box\b|\brun\s+a\s+(?:quick\s+)?search\b|\bsearch\s+the\b|\bsearch\s+journals?\b|\bsearch\s+legislation\b/iu.test(primaryText.slice(expandedSearch.matchStart, expandedSearch.matchEnd))) {
    inputBindings.targetQuery = expandedSearch.query;
    if (expandedSearch.searchScope !== undefined) {
      inputBindings.searchScope = expandedSearch.searchScope;
      trace.push(`stage:searchScope=${expandedSearch.searchScope}`);
    }
    if (expandedSearch.filterHint !== undefined) {
      inputBindings.filterHint = expandedSearch.filterHint;
      trace.push(`stage:filterHint="${expandedSearch.filterHint}"`);
    }
    trace.push(`binding:targetQuery="${expandedSearch.query}"`);
    for (const word of expandedSearch.query.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
    claim(expandedSearch.matchStart, expandedSearch.matchEnd);
  } else {
    const searchQuoted = SEARCH_QUOTED_RE.exec(primaryText);
    if (searchQuoted?.index !== undefined && !isClaimed(searchQuoted.index, searchQuoted.index + searchQuoted[0].length)) {
      const query = (searchQuoted[1] ?? searchQuoted[2] ?? "").trim();
      if (query.length > 0) {
        inputBindings.targetQuery = query;
        trace.push(`binding:targetQuery="${query}"`);
        for (const word of query.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
        claim(searchQuoted.index, searchQuoted.index + searchQuoted[0].length);
      }
    }
  }
  const typeQuoted = TYPE_QUOTED_RE.exec(primaryText);
  if (typeQuoted?.index !== undefined && !isClaimed(typeQuoted.index, typeQuoted.index + typeQuoted[0].length)) {
    const textVal = (typeQuoted[1] ?? typeQuoted[2] ?? "").trim();
    if (textVal.length > 0) {
      inputBindings.text = textVal;
      trace.push(`binding:text="${textVal}"`);
      if (typeQuoted[3] !== undefined && typeQuoted[3].trim().length > 0) {
        inputBindings.targetField = typeQuoted[3].trim().toLowerCase();
      }
      claim(typeQuoted.index, typeQuoted.index + typeQuoted[0].length);
    }
  }
  for (const match of primaryText.matchAll(QUOTED_FIELD_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    const rawKey = match[1];
    const value = (match[2] ?? match[3] ?? "").trim();
    if (rawKey === undefined || value.length === 0) continue;
    const key = normalizeFieldKey(rawKey);
    inputBindings[key] = value;
    trace.push(`binding:${key}="${value}"`);
    claim(start, start + match[0].length);
  }
  for (const match of primaryText.matchAll(SELECT_OPTION_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    const rawKey = match[1];
    const value = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (rawKey === undefined || value.length === 0 || ATTRIBUTE_SKIP_VALUES.has(value.toLowerCase())) continue;
    const key = normalizeFieldKey(rawKey);
    if (key === "size" || key === "color") {
      pushConstraint({ field: key, operator: "eq", value: literal(value) });
    } else if (inputBindings[key] === undefined) {
      inputBindings[key] = value;
      trace.push(`binding:${key}="${value}"`);
    }
    claim(start, start + match[0].length);
  }
  for (const match of primaryText.matchAll(UNQUOTED_FIELD_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    const rawKey = match[1];
    const value = match[2]?.trim();
    if (rawKey === undefined || value === undefined || value.length === 0) continue;
    if (ATTRIBUTE_SKIP_VALUES.has(value.toLowerCase()) || PREDICATE_VERB_SKIP.test(value)) continue;
    const key = normalizeFieldKey(rawKey);
    if (inputBindings[key] === undefined) {
      inputBindings[key] = value;
      trace.push(`binding:${key}="${value}"`);
      for (const word of value.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
      claim(start, start + match[0].length);
    }
  }
  if (inputBindings.targetQuery === undefined) {
    const searchUnquoted = SEARCH_UNQUOTED_RE.exec(primaryText);
    if (searchUnquoted?.index !== undefined && !isClaimed(searchUnquoted.index, searchUnquoted.index + searchUnquoted[0].length)) {
      const rawQuery = searchUnquoted[1]?.trim();
      if (rawQuery !== undefined && rawQuery.length > 0 && !ATTRIBUTE_SKIP_VALUES.has(rawQuery.toLowerCase())) {
        inputBindings.targetQuery = rawQuery;
        trace.push(`binding:targetQuery="${rawQuery}"`);
        for (const word of rawQuery.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
        claim(searchUnquoted.index, searchUnquoted.index + searchUnquoted[0].length);
      }
    }
  }

  let hasCheckClause = false;
  for (const [pattern, key] of [
    [ACCEPT_TERMS_RE, "acceptTerms"],
    [ACCEPT_PRIVACY_RE, "acceptPrivacy"],
    [SUBSCRIBE_CHECK_RE, "subscribe"]
  ] as const) {
    const m = pattern.exec(primaryText);
    if (m?.index !== undefined) {
      inputBindings[key] = true;
      hasCheckClause = true;
      trace.push(`binding:${key}=true`);
      claim(m.index, m.index + m[0].length);
    }
  }

  // 9. Variant selection in "add Large to cart" phrases.
  const variantMatch = VARIANT_SIZE_ACTION_RE.exec(primaryText);
  if (variantMatch?.index !== undefined && variantMatch[1] !== undefined) {
    const variant = variantMatch[1].trim();
    inputBindings.variant = variant;
    excludedDescriptorWords.add(variant.toLowerCase());
    trace.push(`binding:variant=${variant}`);
    claim(variantMatch.index, variantMatch.index + variantMatch[0].length);
  }

  // 10. Explicit attribute constraints ("category lighting", "color blue", "size M").
  for (const match of primaryText.matchAll(IN_CATEGORY_SUFFIX_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    const value = match[1]?.trim().toLowerCase();
    if (value === undefined || ATTRIBUTE_SKIP_VALUES.has(value)) continue;
    pushConstraint({ field: "category", operator: "eq", value: literal(value) });
    excludedDescriptorWords.add(value);
    claim(start, start + match[0].length);
  }
  for (const match of primaryText.matchAll(EXPLICIT_ATTR_RE)) {
    const start = match.index;
    if (start === undefined || isClaimed(start, start + match[0].length)) continue;
    const rawField = match[1];
    const rawVal = match[2];
    if (rawField === undefined || rawVal === undefined) continue;
    const field = normalizeFieldKey(rawField);
    const cleaned = rawVal.replace(/^['"]|['"]$/gu, "").trim();
    if (cleaned.length === 0 || ATTRIBUTE_SKIP_VALUES.has(cleaned.toLowerCase())) continue;
    const normalizedVal = field === "size" ? cleaned : cleaned.toLowerCase();
    pushConstraint({ field, operator: "eq", value: literal(normalizedVal) });
    excludedDescriptorWords.add(cleaned.toLowerCase());
    claim(start, start + match[0].length);
  }

  const hasFilterClause = FILTER_CLAUSE_RE.test(primaryText) || filterAtoms.length > 0;
  const residual = buildResidualText(primaryText, consumedRanges);
  const { itemPhrase, descriptors } = extractTargetItemDescriptors(residual, excludedDescriptorWords);

  for (const f of ["price", "salary", "compensation", "pay", "wage", "rent", "bid", "fee", "rating"]) checkNumericBoundsContradiction(f, constraints, contradictions);
  checkAttributeEqContradictions(constraints, contradictions);

  const filterExpr: GoalFilterExpr | undefined =
    filterAtoms.length === 0
      ? undefined
      : filterAtoms.length === 1
        ? filterAtoms[0]!
        : { kind: "and", exprs: filterAtoms };
  const extractionPolicy = buildExtractionPolicy(directives);

  return {
    constraints,
    ...(filterExpr !== undefined ? { filterExpr } : {}),
    ...(extractionPolicy !== undefined ? { extractionPolicy } : {}),
    ...(directives.sort !== undefined ? { sortSpec: directives.sort } : {}),
    ...(directives.batchLimit !== undefined ? { batchLimit: directives.batchLimit } : {}),
    ...(directives.rowLimit !== undefined ? { rowLimit: directives.rowLimit } : {}),
    ...(directives.dedupeBy !== undefined ? { dedupeBy: directives.dedupeBy } : {}),
    ...(directives.preserveOrder !== undefined ? { preserveOrder: directives.preserveOrder } : {}),
    ...(directives.optionalFields !== undefined ? { optionalFields: directives.optionalFields } : {}),
    ...(directives.sourceHint !== undefined ? { sourceHint: directives.sourceHint } : {}),
    ...(siteFraming.siteHint !== undefined ? { siteHint: siteFraming.siteHint } : {}),
    ...(directives.select !== undefined ? { select: directives.select } : {}),
    inputBindings,
    ...(directives.fields !== undefined ? { explicitFields: directives.fields } : {}),
    forbiddenActions: [...(options.forbiddenActions ?? [])],
    ...(itemPhrase !== undefined ? { itemPhrase } : {}),
    descriptorTokens: descriptors,
    placeholders,
    hasFilterClause,
    hasSortClause: directives.hasSortClause,
    hasCheckClause,
    consumedSpans,
    consumedRanges,
    contradictions,
    trace
  };
}
