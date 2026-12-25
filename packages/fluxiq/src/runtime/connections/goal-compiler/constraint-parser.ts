import type {
  ConceptLexiconEntry,
  FactTerm,
  GoalConstraint,
  GoalSelection
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import {
  extractCurrencies,
  extractCurrencyCodes,
  extractIsoDates,
  extractRatings
} from "../grounding/index.ts";
import type { ParsedGoalConstraints } from "./types.ts";

/** Split result separating positive goal instructions from trailing safety exclusion clauses. */
export type ExclusionSplitResult = {
  readonly primaryText: string;
  readonly exclusionClauses: readonly string[];
  readonly forbiddenActions: readonly string[];
  readonly trace: readonly string[];
};

const EXCLUSION_SPLIT_RE =
  /(?:,\s*|\s+)(?:but\s+(?:please\s+)?(?:do\s+not|don't|never)|and\s+(?:please\s+)?(?:do\s+not|don't|never)|(?:do\s+not|don't|never)(?=\s+(?:place|complete|confirm|finalize|commit|checkout|check\s+out|pay|buy|purchase|submit|delete|remove|erase|publish|post|send|charge|transfer|cancel)\b)|without\s+(?:actually\s+)?|stop\s+(?:before|short\s+of)\s+|except\s+(?:do\s+not|don't)\s+)(.+)$/iu;

const FORBIDDEN_ACTION_RULES: readonly (readonly [string, RegExp])[] = [
  ["confirm_order", /\b(?:plac(?:e|ing)|confirm(?:ing)?|complet(?:e|ing)|finaliz(?:e|ing)|commit(?:ting)?)\s+(?:the\s+|my\s+|this\s+|an?\s+)?(?:order|purchase|transaction|payment)\b|\b(?:check(?:ing)?\s*out|checkout|pay(?:ing)?(?:\s+now)?|charg(?:e|ing))\b/iu],
  ["delete_resource", /\b(?:delet(?:e|ing)|remov(?:e|ing)|eras(?:e|ing)|destroy(?:ing)?|wip(?:e|ing))\b/iu],
  ["publish_content", /\b(?:publish(?:ing)?|post(?:ing)?|deploy(?:ing)?|go(?:ing)?\s+live)\b/iu],
  ["submit_form", /\b(?:submitt?(?:ing)?|send(?:ing)?)\b/iu],
  ["purchase_item", /\b(?:buy(?:ing)?|purchas(?:e|ing)|order(?:ing)?)\b/iu],
  ["cancel_resource", /\bcancel(?:l?ing)?\b/iu]
];

const PLACEHOLDER_RE = /\{([a-zA-Z_][a-zA-Z0-9_]*)\}/gu;

const CURRENCY_TOKEN_SRC = "(?:[$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?|(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|NZD|INR)\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:,\\d{3})*(?:\\.\\d+)?\\s*(?:USD|EUR|GBP|CAD|AUD|JPY|CHF|NZD|INR)|\\d+(?:,\\d{3})*(?:\\.\\d+)?)";

const PRICE_RANGE_RE = new RegExp(
  `\\b(?:between|from)\\s+(${CURRENCY_TOKEN_SRC})\\s+(?:and|to|through|-)\\s+(${CURRENCY_TOKEN_SRC})\\b|\\b([$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s*(?:-|to)\\s*([$€£¥]\\s*\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\b`,
  "giu"
);

const PRICE_LTE_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b(?:price\\s+)?(?:under|below|at\\s+most|no\\s+more\\s+than|up\\s+to|within|budget(?:\\s+of)?|max(?:imum)?(?:\\s+price)?(?:\\s+of)?)\\s+|<=\\s*)(${CURRENCY_TOKEN_SRC})(?!\\s*(?:stars?|★|\\+|\\/\\s*(?:5|10|100)|%|percent|units?|items?|copies?|packs?))`,
  "giu"
);

const PRICE_LT_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b(?:price\\s+)?(?:strictly\\s+under|less\\s+than|cheaper\\s+than)\\s+|(?<![<>])<(?!=)\\s*)(${CURRENCY_TOKEN_SRC})(?!\\s*(?:stars?|★|\\+|\\/\\s*(?:5|10|100)|%|percent|units?|items?|copies?|packs?))`,
  "giu"
);

const PRICE_GTE_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b(?:price\\s+)?(?:at\\s+least|no\\s+less\\s+than|starting\\s+at|min(?:imum)?(?:\\s+price)?(?:\\s+of)?)\\s+|>=\\s*)(${CURRENCY_TOKEN_SRC})(?!\\s*(?:stars?|★|\\+|\\/\\s*(?:5|10|100)|%|percent|units?|items?|copies?|packs?))`,
  "giu"
);

const PRICE_GT_RE = new RegExp(
  `(?:(?<!rating\\s)(?<!rated\\s)\\b(?:price\\s+)?(?:over|above|more\\s+than|greater\\s+than)\\s+|(?<![<>])>(?!=)\\s*)(${CURRENCY_TOKEN_SRC})(?!\\s*(?:stars?|★|\\+|\\/\\s*(?:5|10|100)|%|percent|units?|items?|copies?|packs?))`,
  "giu"
);

const PRICE_EQ_RE = new RegExp(
  `(?<!rating\\s)(?<!rated\\s)\\b(?:priced\\s+at|exactly|price\\s*(?:is|=|of))\\s+(${CURRENCY_TOKEN_SRC})\\b`,
  "giu"
);

const PRICE_OR_LESS_RE = new RegExp(`(${CURRENCY_TOKEN_SRC})\\s+or\\s+(?:less|under|below)\\b`, "giu");
const PRICE_OR_MORE_RE = new RegExp(`(${CURRENCY_TOKEN_SRC})\\s+or\\s+(?:more|above|higher)\\b`, "giu");

const RATING_RANGE_RE =
  /\b(?:rating|rated)\s+(?:between|from)\s+(\d+(?:\.\d+)?)\s+(?:and|to)\s+(\d+(?:\.\d+)?)(?:\s*(?:stars?|\/\s*5))?\b/giu;
const RATING_GTE_RE =
  /\b(?:rating\s*(?:>=|at\s+least|of\s+at\s+least|min(?:imum)?(?:\s+of)?)|rated\s+(?:at\s+least|>=)?|min(?:imum)?\s+rating(?:\s+of)?)\s*(\d+(?:\.\d+)?)(?:\s*(?:\/\s*(?:5|10)|stars?|or\s+(?:higher|more|above)))?\b|\b(\d+(?:\.\d+)?)\s*(?:\+\s*stars?|stars?\s+or\s+(?:higher|more|above)|out\s+of\s+5\s+or\s+higher)\b|\bat\s+least\s+(\d+(?:\.\d+)?)\s*(?:stars?|★|out\s+of\s+5)\b/giu;
const RATING_GT_RE =
  /\b(?:rating\s*>\s*(\d+(?:\.\d+)?)|rated\s+(?:above|over|more\s+than)\s*(\d+(?:\.\d+)?)|(?:above|over|more\s+than)\s+(\d+(?:\.\d+)?)\s*(?:stars?|★|\/\s*5))\b/giu;
const RATING_LTE_RE =
  /\b(?:rating\s*(?:<=|at\s+most|max(?:imum)?(?:\s+of)?)|rated\s+(?:at\s+most|under|below|<=)|max(?:imum)?\s+rating(?:\s+of)?)\s*(\d+(?:\.\d+)?)(?:\s*(?:stars?|★|\/\s*5))?\b|\bat\s+most\s+(\d+(?:\.\d+)?)\s*(?:stars?|★)\b|\b(\d+(?:\.\d+)?)\s*stars?\s+or\s+(?:less|lower|below)\b/giu;
const RATING_LT_RE =
  /\b(?:rating\s*<\s*|below\s+|under\s+)(\d+(?:\.\d+)?)\s*(?:stars?|★)\b/giu;

const NEGATED_NEGATIVE_AVAIL_RE =
  /\b(?:not|never|no\s+longer)\s+(?:out\s+of\s+stock|sold\s+out|unavailable|discontinued|back[- ]?ordered?)\b/giu;
const NEGATIVE_AVAIL_RE =
  /\b(?:out[- ]of[- ]stock|sold[- ]out|unavailable|not\s+in\s+stock|not\s+available|no\s+stock|discontinued)\b/giu;
const POSITIVE_AVAIL_RE =
  /\b(?:in[- ]stock|available(?:\s+now|\s+today)?|ready\s+to\s+ship|in\s+supply|obtainable)\b/giu;

const CHEAPEST_RE = /\b(?:cheapest|lowest[- ]pric(?:e|ed)|least\s+expensive|most\s+affordable|lowest\s+cost)\b/iu;
const MOST_EXPENSIVE_RE = /\b(?:most\s+expensive|highest[- ]pric(?:e|ed)|priciest)\b/iu;
const HIGHEST_RATED_RE = /\b(?:highest[- ]rated|best[- ]rated|top[- ]rated|best[- ]reviewed|highest\s+rating)\b/iu;
const LOWEST_RATED_RE = /\b(?:lowest[- ]rated|worst[- ]rated|lowest\s+rating)\b/iu;

const SORT_CLAUSE_RE =
  /\b(?:sort|order)\s+(?:(?:results?|items?|products?|rows?|records?|entries|them|list)\s+)?(?:by\s+)?([a-z][a-z0-9_]*)\s+(?:from\s+)?(low\s+to\s+high|high\s+to\s+low|ascending|asc|descending|desc|smallest\s+first|largest\s+first|oldest\s+first|newest\s+first|a\s*(?:to|-)\s*z|z\s*(?:to|-)\s*a)\b/giu;
const SORT_FIELD_ONLY_RE =
  /\b(?:sort|order)\s+(?:(?:results?|items?|products?|rows?|records?|entries|them|list)\s+)?by\s+([a-z][a-z0-9_]*)\b/giu;

const LIMIT_RE =
  /\b(?:top|first)\s+(\d+)\b|\b(\d+)\s+(?:cheapest|highest[- ]rated|most\s+expensive|best[- ]rated|records?|rows?|listings?)\b/iu;
const QUANTITY_RE =
  /\b(?:qty|quantity)\s*(?::|=|of)?\s*(\d+)\b|\b(\d+)\s+(?:units?|copies|packs?|pieces?|pcs)\b/iu;

const EXPLICIT_ATTR_RE =
  /\b(?:in\s+(?:the\s+)?)?(category|color|colour|material|size|brand)\s*(?::|=|\s+is\s+|\s+of\s+|\s+)("[^"]+"|'[^']+'|[a-zA-Z0-9][a-zA-Z0-9_-]*)(?:\s+(?:category|department))?\b/giu;
const IN_CATEGORY_SUFFIX_RE = /\bin\s+(?:the\s+)?([a-zA-Z][a-zA-Z0-9_-]*)\s+(?:category|department)\b/giu;

const VARIANT_SIZE_ACTION_RE =
  /\b(?:add|put|pick|choose|select)\s+(?:size\s+)?(xx-?small|x-?small|extra[- ]small|small|medium|large|x-?large|xx-?large|extra[- ]large|xxl|xl|xs|sm|md|lg|[sml])\s+(?:one\s+)?(?:to\s+(?:my\s+|the\s+)?(?:cart|bag|basket|order)|in\s+(?:my\s+|the\s+)?(?:cart|bag|basket))/iu;

const EMAIL_BINDING_RE = /\b(?:email(?:\s+address)?\s*(?::|=|\s+to\s+|\s+)?)([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/iu;
const PHONE_BINDING_RE = /\b(?:phone|telephone|tel|mobile)(?:\s+number)?\s*(?::|=|\s+is\s+|\s+)(\+?[0-9][0-9\s()-]{5,}[0-9])\b/iu;

const SEARCH_QUOTED_RE = /\b(?:search(?:\s+for)?|look\s*up|lookup|query)\s+(?:"([^"]+)"|'([^']+)')/iu;
const SEARCH_UNQUOTED_RE =
  /\b(?:search(?:\s+for)?|look\s*up|lookup|query)\s+([a-zA-Z0-9][a-zA-Z0-9\s&+'/-]*?)(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|\bunder\b|\bbelow\b|\bover\b|\babove\b|\bwith\b|\bsort\b|\bfilter\b|\bin\s+stock\b|\bthat\b|$))/iu;

const TYPE_QUOTED_RE = /\b(?:type|enter|input|write)\s+(?:"([^"]+)"|'([^']+)')(?:\s+in(?:to)?\s+(?:the\s+)?([a-zA-Z0-9_ -]+?))?(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|$))/iu;

const QUOTED_FIELD_RE =
  /\b(name|full\s+name|username|requester|department|notes?|plan|tier|role|option|title|subject|message|comment|address|city|country|company|organization|zip|postal|code|region|passcode|status)\s*(?::|=|\s+as\s+|\s+to\s+|\s+)(?:"([^"]+)"|'([^']+)')/giu;

const SELECT_OPTION_RE =
  /\b(?:select|choose|pick|set)\s+(?:the\s+)?(plan|tier|role|option|method|country|region|shipping|status|size|color|colour)\s*(?::|=|\s+to\s+|\s+as\s+|\s+)(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9][a-zA-Z0-9_-]*))/giu;

const UNQUOTED_FIELD_STOP =
  "(?:,|;|\\.|!|\\?|\\band\\b|\\bthen\\b|\\bchoose\\b|\\bselect\\b|\\bpick\\b|\\baccept\\b|\\bagree\\b|\\bcheck\\b|\\btick\\b|\\bsubmit\\b|\\bsend\\b|\\bregister\\b|\\bsave\\b|\\bemail\\b|\\bphone\\b|\\bdepartment\\b|\\bnotes?\\b|\\bplan\\b|\\btier\\b|\\brole\\b|\\bname\\b|\\brequester\\b|\\bwith\\b|$)";
const UNQUOTED_FIELD_RE = new RegExp(
  `\\b(name|full\\s+name|username|requester|department|notes?|company|city|zip|postal|country|passcode)\\s*(?::|=|\\s+)([a-zA-Z0-9][a-zA-Z0-9 ._-]*?)(?=\\s*${UNQUOTED_FIELD_STOP})`,
  "giu"
);

const ACCEPT_TERMS_RE = /\b(?:accept|agree\s+to|tick|check)\s+(?:the\s+)?(?:terms(?:\s+and\s+conditions|\s+of\s+(?:service|use))?|tos)\b/iu;
const ACCEPT_PRIVACY_RE = /\b(?:accept|agree\s+to|tick|check)\s+(?:the\s+)?privacy(?:\s+policy)?\b/iu;
const SUBSCRIBE_CHECK_RE = /\b(?:opt\s+in|subscribe(?:\s+to\s+(?:updates|newsletter|emails))?|enable\s+notifications)\b/iu;

const EXPLICIT_FIELDS_RE =
  /\b(?:with\s+fields?|fields?:|columns?:|including|containing)\s+([a-zA-Z0-9_,\s]+?)(?=\s*(?:\.|!|\?|\band\s+(?:flag|triage|sort|filter|save|export|send)\b|$))/iu;

const FILTER_CLAUSE_RE = /\bfilter(?:ing|ed)?\b/iu;
const DATE_BEFORE_RE = /\bbefore\s+(\d{4}-\d{2}-\d{2})\b/giu;
const DATE_AFTER_RE = /\bafter\s+(\d{4}-\d{2}-\d{2})\b/giu;
const DATE_ON_RE = /\bon\s+(\d{4}-\d{2}-\d{2})\b/giu;

const COLOR_WORDS = new Set([
  "beige", "black", "blue", "brass", "bronze", "brown", "copper", "cream",
  "gold", "gray", "green", "grey", "ivory", "navy", "orange", "pink",
  "purple", "red", "silver", "teal", "white", "yellow"
]);

const MATERIAL_WORDS = new Set([
  "acrylic", "aluminum", "aluminium", "bamboo", "canvas", "ceramic", "cotton",
  "fleece", "glass", "insulated", "iron", "leather", "linen", "matte", "metal",
  "nylon", "oak", "plastic", "porcelain", "silicone", "stainless", "steel",
  "stoneware", "titanium", "walnut", "wood", "wooden", "wool"
]);

const SIZE_ADJECTIVES = new Set([
  "small", "medium", "large", "xl", "xxl", "xs", "mini", "compact", "oversized"
]);

const ATTRIBUTE_SKIP_VALUES = new Set([
  "the", "a", "an", "to", "in", "on", "of", "for", "and", "or", "is", "are",
  "with", "that", "this", "it", "my", "your", "from", "by", "as", "into"
]);

const DESCRIPTOR_STOP_WORDS = new Set([
  "a", "an", "the", "my", "your", "our", "their", "this", "that", "these", "those",
  "it", "them", "one", "ones", "item", "items", "product", "products", "thing", "things",
  "something", "anything", "good", "nice", "best", "top", "first", "all", "any", "some",
  "in", "on", "at", "of", "to", "for", "from", "by", "with", "under", "below", "over",
  "above", "at", "most", "least", "between", "and", "or", "is", "are", "be", "being",
  "was", "were", "has", "have", "had", "then", "also", "please", "me", "us", "out",
  "stock", "available", "unavailable", "sold", "ready", "ship", "price", "priced",
  "cost", "rating", "rated", "star", "stars", "sort", "sorted", "order", "ordered",
  "filter", "filtered", "asc", "ascending", "desc", "descending", "low", "high",
  "cheapest", "expensive", "highest", "lowest", "cart", "bag", "basket", "tote",
  "add", "put", "buy", "purchase", "find", "pick", "choose", "select", "grab", "get",
  "search", "look", "up", "query", "category", "department", "color", "colour",
  "material", "size", "brand", "quantity", "qty", "usd", "eur", "gbp", "cad", "aud",
  "jpy", "chf", "nzd", "inr", "dollars", "euros", "pounds", "less", "more", "than",
  "not", "no", "never", "only", "new", "now", "today"
]);

function literal(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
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

function parseSingleAmount(rawToken: string, currencyCodes: readonly string[]): number | undefined {
  const currencies = extractCurrencies(rawToken, currencyCodes);
  if (currencies[0] !== undefined) {
    return currencies[0].amount;
  }
  const plain = Number.parseFloat(rawToken.replace(/,/gu, ""));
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
    // Preserve unrecognized exclusion phrase without losing it silently.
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
    const key = entry.field;
    const serialized = String(entry.value.value);
    const seen = eqByField.get(key) ?? new Set<string>();
    seen.add(serialized);
    eqByField.set(key, seen);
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
    if (!headTokens.includes(token)) {
      headTokens.push(token);
    }
  }

  const itemPhrase = headTokens.length > 0 ? headTokens.join(" ") : undefined;
  return { ...(itemPhrase !== undefined ? { itemPhrase } : {}), descriptors };
}

/** Deterministically extracts constraints, selections, bindings, fields, exclusions, and contradictions. */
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
  const inputBindings: Record<string, JsonValue> = { ...(options.initialInputValues ?? {}) };
  const contradictions: string[] = [];
  const trace: string[] = [];
  const consumedSpans: string[] = [];
  const seenConstraintKeys = new Set<string>();
  const excludedDescriptorWords = new Set<string>();

  const pushConstraint = (constraint: GoalConstraint, label?: string): void => {
    const valKey = constraint.value.kind === "literal"
      ? String(constraint.value.value)
      : constraint.value.kind === "variable"
        ? `?${constraint.value.name}`
        : `#${constraint.value.nodeId}`;
    const key = `${constraint.field}:${constraint.operator}:${valKey}`;
    if (seenConstraintKeys.has(key)) return;
    seenConstraintKeys.add(key);
    constraints.push(constraint);
    trace.push(label ?? `constraint:${constraint.field} ${constraint.operator} ${valKey}`);
  };

  let residual = primaryText;
  const consume = (span: string): void => {
    if (span.trim().length > 0) consumedSpans.push(span.trim());
    residual = residual.replace(span, " ");
  };

  const placeholders = extractPlaceholders(primaryText);

  // 1. Rating ranges & bounds BEFORE price bounds so "rating at least 4.0" is never parsed as price.
  for (const match of [...residual.matchAll(RATING_RANGE_RE)]) {
    const low = Number.parseFloat(match[1] ?? "");
    const high = Number.parseFloat(match[2] ?? "");
    if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
    pushConstraint({ field: "rating", operator: "gte", value: literal(low) });
    pushConstraint({ field: "rating", operator: "lte", value: literal(high) });
    consume(match[0]);
  }
  const ratingSingleRules: readonly (readonly [GoalConstraint["operator"], RegExp])[] = [
    ["gte", RATING_GTE_RE],
    ["gt", RATING_GT_RE],
    ["lte", RATING_LTE_RE],
    ["lt", RATING_LT_RE]
  ];
  for (const [operator, pattern] of ratingSingleRules) {
    for (const match of [...residual.matchAll(pattern)]) {
      const rawVal = match[1] ?? match[2] ?? match[3];
      if (rawVal === undefined) continue;
      const val = Number.parseFloat(rawVal);
      if (!Number.isFinite(val)) continue;
      pushConstraint({ field: "rating", operator, value: literal(val) });
      consume(match[0]);
    }
  }
  // Check standalone star ratings (e.g., "4.5 stars") when no comparator matched.
  const standaloneRatings = extractRatings(residual);
  for (const rating of standaloneRatings) {
    pushConstraint({ field: "rating", operator: "gte", value: literal(rating.value) });
    consume(rating.raw);
  }

  // 2. Price ranges next so inner endpoints aren't double-counted.
  for (const match of [...residual.matchAll(PRICE_RANGE_RE)]) {
    const lowRaw = match[1] ?? match[3];
    const highRaw = match[2] ?? match[4];
    if (lowRaw === undefined || highRaw === undefined) continue;
    const low = parseSingleAmount(lowRaw, currencyCodes);
    const high = parseSingleAmount(highRaw, currencyCodes);
    if (low === undefined || high === undefined) continue;
    const curr = detectCurrencyCode(lowRaw, currencyCodes) ?? detectCurrencyCode(highRaw, currencyCodes);
    pushConstraint({ field: "price", operator: "gte", value: literal(low) }, `constraint:price>=${String(low)}${curr !== undefined ? ` ${curr}` : ""}`);
    pushConstraint({ field: "price", operator: "lte", value: literal(high) }, `constraint:price<=${String(high)}${curr !== undefined ? ` ${curr}` : ""}`);
    if (curr !== undefined) inputBindings.currency = curr;
    consume(match[0]);
  }

  // 3. Single-sided price bounds on remaining text.
  const priceSingleRules: readonly (readonly [GoalConstraint["operator"], RegExp])[] = [
    ["lt", PRICE_LT_RE],
    ["lte", PRICE_LTE_RE],
    ["lte", PRICE_OR_LESS_RE],
    ["gt", PRICE_GT_RE],
    ["gte", PRICE_GTE_RE],
    ["gte", PRICE_OR_MORE_RE],
    ["eq", PRICE_EQ_RE]
  ];
  for (const [operator, pattern] of priceSingleRules) {
    for (const match of [...residual.matchAll(pattern)]) {
      const rawAmount = match[1];
      if (rawAmount === undefined) continue;
      const amount = parseSingleAmount(rawAmount, currencyCodes);
      if (amount === undefined) continue;
      const curr = detectCurrencyCode(rawAmount, currencyCodes);
      pushConstraint(
        { field: "price", operator, value: literal(amount) },
        `constraint:price ${operator} ${String(amount)}${curr !== undefined ? ` ${curr}` : ""}`
      );
      if (curr !== undefined && inputBindings.currency === undefined) {
        inputBindings.currency = curr;
      }
      consume(match[0]);
    }
  }

  // 4. Availability polarity with double-negation handling ("not out of stock" -> available: true).
  let availScan = residual;
  let sawPositiveAvail = false;
  let sawNegativeAvail = false;
  for (const match of [...availScan.matchAll(NEGATED_NEGATIVE_AVAIL_RE)]) {
    sawPositiveAvail = true;
    consume(match[0]);
    availScan = availScan.replace(match[0], " ");
  }
  for (const match of [...availScan.matchAll(NEGATIVE_AVAIL_RE)]) {
    sawNegativeAvail = true;
    consume(match[0]);
    availScan = availScan.replace(match[0], " ");
  }
  for (const match of [...availScan.matchAll(POSITIVE_AVAIL_RE)]) {
    sawPositiveAvail = true;
    consume(match[0]);
    availScan = availScan.replace(match[0], " ");
  }
  if (sawPositiveAvail) pushConstraint({ field: "available", operator: "eq", value: literal(true) });
  if (sawNegativeAvail) pushConstraint({ field: "available", operator: "eq", value: literal(false) });

  // 5. Sort & selection clauses.
  const sortOrders: Array<{ readonly orderBy: string; readonly direction: "asc" | "desc" }> = [];
  let hasSortClause = false;
  const pushSort = (orderBy: string, direction: "asc" | "desc", span?: string): void => {
    hasSortClause = true;
    sortOrders.push({ orderBy, direction });
    trace.push(`select:orderBy=${orderBy} ${direction}`);
    if (span !== undefined) consume(span);
  };

  const cheapestMatch = CHEAPEST_RE.exec(residual);
  if (cheapestMatch !== null) pushSort("price", "asc", cheapestMatch[0]);
  const priciestMatch = MOST_EXPENSIVE_RE.exec(residual);
  if (priciestMatch !== null) pushSort("price", "desc", priciestMatch[0]);
  const highestRatedMatch = HIGHEST_RATED_RE.exec(residual);
  if (highestRatedMatch !== null) pushSort("rating", "desc", highestRatedMatch[0]);
  const lowestRatedMatch = LOWEST_RATED_RE.exec(residual);
  if (lowestRatedMatch !== null) pushSort("rating", "asc", lowestRatedMatch[0]);

  for (const match of [...residual.matchAll(SORT_CLAUSE_RE)]) {
    const field = match[1]?.toLowerCase();
    const rawDir = match[2]?.toLowerCase();
    if (field === undefined || rawDir === undefined) continue;
    const isDesc =
      rawDir.includes("high to low") ||
      rawDir.includes("desc") ||
      rawDir.includes("largest") ||
      rawDir.includes("newest") ||
      rawDir.startsWith("z");
    pushSort(field, isDesc ? "desc" : "asc", match[0]);
  }
  if (sortOrders.length === 0) {
    for (const match of [...residual.matchAll(SORT_FIELD_ONLY_RE)]) {
      const field = match[1]?.toLowerCase();
      if (field === undefined) continue;
      pushSort(field, "asc", match[0]);
    }
  }

  for (let i = 0; i < sortOrders.length; i += 1) {
    const a = sortOrders[i]!;
    for (let j = i + 1; j < sortOrders.length; j += 1) {
      const b = sortOrders[j]!;
      if (a.orderBy === b.orderBy && a.direction !== b.direction) {
        contradictions.push(
          `Conflicting sort direction for "${a.orderBy}": ${a.direction} vs ${b.direction}.`
        );
      }
    }
  }

  // 6. Quantity & limit.
  const qtyMatch = QUANTITY_RE.exec(residual);
  if (qtyMatch !== null) {
    const parsedQty = Number.parseInt(qtyMatch[1] ?? qtyMatch[2] ?? "", 10);
    if (Number.isInteger(parsedQty) && parsedQty > 0) {
      inputBindings.quantity = parsedQty;
      trace.push(`binding:quantity=${String(parsedQty)}`);
      consume(qtyMatch[0]);
    }
  }

  let limit: number | undefined;
  const limitMatch = LIMIT_RE.exec(residual);
  if (limitMatch !== null) {
    const parsedLimit = Number.parseInt(limitMatch[1] ?? limitMatch[2] ?? "", 10);
    if (Number.isInteger(parsedLimit) && parsedLimit > 0) {
      limit = parsedLimit;
      trace.push(`select:limit=${String(parsedLimit)}`);
      consume(limitMatch[0]);
    }
  }

  // 7. ISO dates (before / after / on).
  for (const match of [...residual.matchAll(DATE_BEFORE_RE)]) {
    const dateVal = extractIsoDates(match[1] ?? "")[0]?.isoDate;
    if (dateVal !== undefined) {
      pushConstraint({ field: "date", operator: "lt", value: literal(dateVal) });
      consume(match[0]);
    }
  }
  for (const match of [...residual.matchAll(DATE_AFTER_RE)]) {
    const dateVal = extractIsoDates(match[1] ?? "")[0]?.isoDate;
    if (dateVal !== undefined) {
      pushConstraint({ field: "date", operator: "gt", value: literal(dateVal) });
      consume(match[0]);
    }
  }
  for (const match of [...residual.matchAll(DATE_ON_RE)]) {
    const dateVal = extractIsoDates(match[1] ?? "")[0]?.isoDate;
    if (dateVal !== undefined) {
      pushConstraint({ field: "date", operator: "eq", value: literal(dateVal) });
      consume(match[0]);
    }
  }

  // 8. Structured & quoted input bindings.
  const emailMatch = EMAIL_BINDING_RE.exec(primaryText);
  if (emailMatch?.[1] !== undefined) {
    inputBindings.email = emailMatch[1];
    trace.push("binding:email");
    excludedDescriptorWords.add(emailMatch[1].toLowerCase());
    consume(emailMatch[0]);
  }
  const phoneMatch = PHONE_BINDING_RE.exec(residual);
  if (phoneMatch?.[1] !== undefined) {
    inputBindings.phone = phoneMatch[1].trim();
    trace.push("binding:phone");
    consume(phoneMatch[0]);
  }
  const searchQuoted = SEARCH_QUOTED_RE.exec(primaryText);
  if (searchQuoted !== null) {
    const query = (searchQuoted[1] ?? searchQuoted[2] ?? "").trim();
    if (query.length > 0) {
      inputBindings.targetQuery = query;
      trace.push(`binding:targetQuery="${query}"`);
      for (const word of query.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
      consume(searchQuoted[0]);
    }
  }
  const typeQuoted = TYPE_QUOTED_RE.exec(residual);
  if (typeQuoted !== null) {
    const textVal = (typeQuoted[1] ?? typeQuoted[2] ?? "").trim();
    if (textVal.length > 0) {
      inputBindings.text = textVal;
      trace.push(`binding:text="${textVal}"`);
      if (typeQuoted[3] !== undefined && typeQuoted[3].trim().length > 0) {
        inputBindings.targetField = typeQuoted[3].trim().toLowerCase();
      }
      consume(typeQuoted[0]);
    }
  }
  for (const match of [...primaryText.matchAll(QUOTED_FIELD_RE)]) {
    const rawKey = match[1];
    const value = (match[2] ?? match[3] ?? "").trim();
    if (rawKey === undefined || value.length === 0) continue;
    const key = normalizeFieldKey(rawKey);
    inputBindings[key] = value;
    trace.push(`binding:${key}="${value}"`);
    consume(match[0]);
  }
  for (const match of [...residual.matchAll(SELECT_OPTION_RE)]) {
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
    consume(match[0]);
  }
  for (const match of [...residual.matchAll(UNQUOTED_FIELD_RE)]) {
    const rawKey = match[1];
    const value = match[2]?.trim();
    if (rawKey === undefined || value === undefined || value.length === 0) continue;
    if (ATTRIBUTE_SKIP_VALUES.has(value.toLowerCase())) continue;
    const key = normalizeFieldKey(rawKey);
    if (inputBindings[key] === undefined) {
      inputBindings[key] = value;
      trace.push(`binding:${key}="${value}"`);
      for (const word of value.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
      consume(match[0]);
    }
  }
  if (inputBindings.targetQuery === undefined) {
    const searchUnquoted = SEARCH_UNQUOTED_RE.exec(primaryText);
    const rawQuery = searchUnquoted?.[1]?.trim();
    if (rawQuery !== undefined && rawQuery.length > 0 && !ATTRIBUTE_SKIP_VALUES.has(rawQuery.toLowerCase())) {
      inputBindings.targetQuery = rawQuery;
      trace.push(`binding:targetQuery="${rawQuery}"`);
      for (const word of rawQuery.toLowerCase().split(/\s+/u)) excludedDescriptorWords.add(word);
    }
  }

  let hasCheckClause = false;
  if (ACCEPT_TERMS_RE.test(primaryText)) {
    inputBindings.acceptTerms = true;
    hasCheckClause = true;
    trace.push("binding:acceptTerms=true");
  }
  if (ACCEPT_PRIVACY_RE.test(primaryText)) {
    inputBindings.acceptPrivacy = true;
    hasCheckClause = true;
    trace.push("binding:acceptPrivacy=true");
  }
  if (SUBSCRIBE_CHECK_RE.test(primaryText)) {
    inputBindings.subscribe = true;
    hasCheckClause = true;
    trace.push("binding:subscribe=true");
  }

  // 9. Variant selection in "add Large to cart" phrases.
  const variantMatch = VARIANT_SIZE_ACTION_RE.exec(primaryText);
  if (variantMatch?.[1] !== undefined) {
    const variant = variantMatch[1].trim();
    inputBindings.variant = variant;
    excludedDescriptorWords.add(variant.toLowerCase());
    trace.push(`binding:variant=${variant}`);
    consume(variantMatch[0]);
  }

  // 10. Explicit attribute constraints ("category lighting", "color blue", "size M").
  for (const match of [...residual.matchAll(IN_CATEGORY_SUFFIX_RE)]) {
    const value = match[1]?.trim().toLowerCase();
    if (value === undefined || ATTRIBUTE_SKIP_VALUES.has(value)) continue;
    pushConstraint({ field: "category", operator: "eq", value: literal(value) });
    excludedDescriptorWords.add(value);
    consume(match[0]);
  }
  for (const match of [...residual.matchAll(EXPLICIT_ATTR_RE)]) {
    const rawField = match[1];
    const rawVal = match[2];
    if (rawField === undefined || rawVal === undefined) continue;
    const field = normalizeFieldKey(rawField);
    const cleaned = rawVal.replace(/^['"]|['"]$/gu, "").trim();
    if (cleaned.length === 0 || ATTRIBUTE_SKIP_VALUES.has(cleaned.toLowerCase())) continue;
    const normalizedVal = field === "size" ? cleaned : cleaned.toLowerCase();
    pushConstraint({ field, operator: "eq", value: literal(normalizedVal) });
    excludedDescriptorWords.add(cleaned.toLowerCase());
    consume(match[0]);
  }

  // 11. Explicit field list for extraction goals.
  let explicitFields: string[] | undefined;
  const fieldsMatch = EXPLICIT_FIELDS_RE.exec(primaryText);
  if (fieldsMatch?.[1] !== undefined) {
    const parsedFields = fieldsMatch[1]
      .split(/\s*(?:,|\band\b)\s*/iu)
      .map((entry) => entry.trim().toLowerCase().replace(/\s+/gu, "_"))
      .filter((entry) => /^[a-z][a-z0-9_]*$/u.test(entry));
    if (parsedFields.length > 0) {
      explicitFields = [...new Set(parsedFields)];
      trace.push(`extract:fields=${explicitFields.join(",")}`);
    }
  }

  const hasFilterClause = FILTER_CLAUSE_RE.test(primaryText);

  // 12. Adjectival descriptors & target item noun extracted from remaining tokens.
  const { itemPhrase, descriptors } = extractTargetItemDescriptors(residual, excludedDescriptorWords);

  // 13. Contradiction checks across numeric bounds & exact attributes.
  checkNumericBoundsContradiction("price", constraints, contradictions);
  checkNumericBoundsContradiction("rating", constraints, contradictions);
  checkAttributeEqContradictions(constraints, contradictions);

  const primarySort = sortOrders[0];
  const select: GoalSelection | undefined =
    primarySort !== undefined || limit !== undefined
      ? {
          targetVar: "item",
          ...(primarySort !== undefined
            ? { orderBy: primarySort.orderBy, direction: primarySort.direction }
            : {}),
          ...(limit !== undefined ? { limit } : {})
        }
      : undefined;

  return {
    constraints,
    ...(select !== undefined ? { select } : {}),
    inputBindings,
    ...(explicitFields !== undefined ? { explicitFields } : {}),
    forbiddenActions: [...(options.forbiddenActions ?? [])],
    ...(itemPhrase !== undefined ? { itemPhrase } : {}),
    descriptorTokens: descriptors,
    placeholders,
    hasFilterClause,
    hasSortClause,
    hasCheckClause,
    consumedSpans,
    contradictions,
    trace
  };
}
