export interface NormalizedText {
  readonly raw: string;
  readonly normalized: string;
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
}

const CONTRACTION_EXPANSIONS: readonly (readonly [RegExp, string])[] = [
  [/\bcan't\b/g, "cannot"],
  [/\bwon't\b/g, "will not"],
  [/\bshan't\b/g, "shall not"],
  [/\bdon't\b/g, "do not"],
  [/\bdoesn't\b/g, "does not"],
  [/\bdidn't\b/g, "did not"],
  [/\bisn't\b/g, "is not"],
  [/\baren't\b/g, "are not"],
  [/\bwasn't\b/g, "was not"],
  [/\bweren't\b/g, "were not"],
  [/\bhaven't\b/g, "have not"],
  [/\bhasn't\b/g, "has not"],
  [/\bhadn't\b/g, "had not"],
  [/\bcouldn't\b/g, "could not"],
  [/\bshouldn't\b/g, "should not"],
  [/\bwouldn't\b/g, "would not"],
  [/\bmustn't\b/g, "must not"],
  [/\bain't\b/g, "is not"]
];

const IRREGULAR_LEMMAS: ReadonlyMap<string, string> = new Map<string, string>(
  Object.entries({
  adding: "add",
  added: "add",
  adds: "add",
  applying: "apply",
  applied: "apply",
  applies: "apply",
  approving: "approve",
  approved: "approve",
  approves: "approve",
  batches: "batch",
  bought: "buy",
  buying: "buy",
  buys: "buy",
  boxes: "box",
  canceling: "cancel",
  cancelling: "cancel",
  canceled: "cancel",
  cancelled: "cancel",
  cancels: "cancel",
  categories: "category",
  checking: "check",
  checked: "check",
  checks: "check",
  children: "child",
  chosen: "choose",
  choosing: "choose",
  classes: "class",
  closing: "close",
  closed: "close",
  closes: "close",
  completing: "complete",
  completed: "complete",
  completes: "complete",
  confirming: "confirm",
  confirmed: "confirm",
  confirms: "confirm",
  continuing: "continue",
  continued: "continue",
  continues: "continue",
  creating: "create",
  created: "create",
  creates: "create",
  deleting: "delete",
  deleted: "delete",
  deletes: "delete",
  denying: "deny",
  denied: "deny",
  denies: "deny",
  dishes: "dish",
  dismissing: "dismiss",
  dismissed: "dismiss",
  dismisses: "dismiss",
  done: "do",
  doing: "do",
  does: "do",
  entries: "entry",
  escalating: "escalate",
  escalated: "escalate",
  escalates: "escalate",
  filtering: "filter",
  filtered: "filter",
  filters: "filter",
  finding: "find",
  found: "find",
  finds: "find",
  flagging: "flag",
  flagged: "flag",
  flags: "flag",
  given: "give",
  giving: "give",
  glasses: "glass",
  gone: "go",
  going: "go",
  goes: "go",
  indices: "index",
  items: "item",
  loading: "load",
  loaded: "load",
  loads: "load",
  logging: "log",
  logged: "log",
  logs: "log",
  made: "make",
  making: "make",
  matches: "match",
  matching: "match",
  matched: "match",
  men: "man",
  mugs: "mug",
  opening: "open",
  opened: "open",
  opens: "open",
  ordering: "order",
  ordered: "order",
  orders: "order",
  paid: "pay",
  paying: "pay",
  pays: "pay",
  people: "person",
  placing: "place",
  placed: "place",
  places: "place",
  proceeding: "proceed",
  proceeded: "proceed",
  proceeds: "proceed",
  purchasing: "purchase",
  purchased: "purchase",
  purchases: "purchase",
  rejecting: "reject",
  rejected: "reject",
  rejects: "reject",
  removing: "remove",
  removed: "remove",
  removes: "remove",
  retrying: "retry",
  retried: "retry",
  retries: "retry",
  saving: "save",
  saved: "save",
  saves: "save",
  searches: "search",
  searching: "search",
  searched: "search",
  selecting: "select",
  selected: "select",
  selects: "select",
  sending: "send",
  sent: "send",
  sends: "send",
  shipping: "ship",
  shipped: "ship",
  ships: "ship",
  signing: "sign",
  signed: "sign",
  signs: "sign",
  sorting: "sort",
  sorted: "sort",
  sorts: "sort",
  statuses: "status",
  stopping: "stop",
  stopped: "stop",
  stops: "stop",
  submitting: "submit",
  submitted: "submit",
  submits: "submit",
  taken: "take",
  taking: "take",
  triaging: "triage",
  triaged: "triage",
  triages: "triage",
  updating: "update",
  updated: "update",
  updates: "update",
  verifying: "verify",
  verified: "verify",
  verifies: "verify",
  watches: "watch",
  went: "go",
  women: "woman"
  })
);

const INVARIANT_TOKENS = new Set<string>([
  "access",
  "address",
  "anything",
  "billing",
  "bonus",
  "bring",
  "business",
  "class",
  "data",
  "disabled",
  "during",
  "enabled",
  "everything",
  "exceed",
  "expired",
  "express",
  "feed",
  "focus",
  "glass",
  "goods",
  "king",
  "less",
  "mass",
  "media",
  "minus",
  "need",
  "news",
  "nothing",
  "pass",
  "pending",
  "plus",
  "pricing",
  "proceed",
  "process",
  "progress",
  "rating",
  "required",
  "ring",
  "seed",
  "series",
  "sing",
  "something",
  "species",
  "speed",
  "spring",
  "status",
  "string",
  "succeed",
  "success",
  "thing",
  "this",
  "warning"
]);

const SILENT_E_STEMS = new Set<string>([
  "approv",
  "chang",
  "clos",
  "complet",
  "configur",
  "continu",
  "creat",
  "delet",
  "disabl",
  "enabl",
  "escalat",
  "finaliz",
  "manag",
  "mov",
  "plac",
  "purchas",
  "remov",
  "sav",
  "triag",
  "updat",
  "us"
]);

const KEEP_DOUBLE_CONSONANT_STEMS = new Set<string>([
  "add",
  "bill",
  "call",
  "cross",
  "dress",
  "fill",
  "miss",
  "pass",
  "press",
  "pull",
  "sell",
  "tell"
]);

const CAMEL_BOUNDARY_PATTERN = /([a-z0-9])([A-Z])/g;
const ACRONYM_BOUNDARY_PATTERN = /([A-Z]+)([A-Z](?:[a-z]{2,}|[a-rt-z](?![a-z])|s[a-z]))/g;
const SNAKE_SEPARATOR_PATTERN = /_+/g;

const IES_PLURAL_PATTERN = /^([a-z]{2,})ies$/;
const IED_PAST_PATTERN = /^([a-z]{2,})ied$/;
const SIBILANT_ES_PATTERN = /^([a-z]{2,}(?:ss|sh|ch|x|z))es$/;
const ING_SUFFIX_PATTERN = /^([a-z]*[aeiouy][a-z]*)ing$/;
const ED_SUFFIX_PATTERN = /^([a-z]*[aeiouy][a-z]*)ed$/;
const PLURAL_S_PATTERN = /^([a-z]{3,})s$/;
const DOUBLE_CONSONANT_END_PATTERN = /^([a-z]+)([bdfgmnprt])\2$/;
const NON_PLURAL_S_ENDINGS = /(?:ss|us|is|as|os)$/;

/** Normalizes casing, identifier boundaries, punctuation variants, contractions, and whitespace deterministically. */
export function normalizeText(text: string): string {
  let normalized = text
    .normalize("NFKC")
    .replace(CAMEL_BOUNDARY_PATTERN, "$1 $2")
    .replace(ACRONYM_BOUNDARY_PATTERN, "$1 $2")
    .toLowerCase()
    .replace(SNAKE_SEPARATOR_PATTERN, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u2013\u2014]/g, "-");

  for (const [pattern, replacement] of CONTRACTION_EXPANSIONS) {
    normalized = normalized.replace(pattern, replacement);
  }

  return normalized.replace(/\s+/g, " ").trim();
}

/** Splits text into lowercase alphanumeric tokens after deterministic normalization. */
export function tokenizeText(text: string): readonly string[] {
  const normalized = normalizeText(text);
  if (normalized.length === 0) return [];
  const rawTokens = normalized.split(/[^a-z0-9]+/);
  return rawTokens.filter((token) => token.length > 0);
}

function finalizeVerbStem(rawStem: string): string {
  if (SILENT_E_STEMS.has(rawStem)) {
    return `${rawStem}e`;
  }
  const doubleMatch = DOUBLE_CONSONANT_END_PATTERN.exec(rawStem);
  if (doubleMatch !== null && !KEEP_DOUBLE_CONSONANT_STEMS.has(rawStem)) {
    const prefix = doubleMatch[1];
    const consonant = doubleMatch[2];
    if (prefix !== undefined && consonant !== undefined) {
      return `${prefix}${consonant}`;
    }
  }
  return rawStem;
}

/** Applies lightweight deterministic English lemmatization to a single normalized token. */
export function lemmatizeToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower.length === 0 || !/^[a-z]+$/.test(lower)) {
    return lower;
  }

  const irregular = IRREGULAR_LEMMAS.get(lower);
  if (irregular !== undefined) {
    return irregular;
  }

  if (INVARIANT_TOKENS.has(lower)) {
    return lower;
  }

  const iesMatch = IES_PLURAL_PATTERN.exec(lower);
  if (iesMatch !== null && iesMatch[1] !== undefined) {
    return `${iesMatch[1]}y`;
  }

  const iedMatch = IED_PAST_PATTERN.exec(lower);
  if (iedMatch !== null && iedMatch[1] !== undefined) {
    return `${iedMatch[1]}y`;
  }

  const esMatch = SIBILANT_ES_PATTERN.exec(lower);
  if (esMatch !== null && esMatch[1] !== undefined) {
    return esMatch[1];
  }

  const ingMatch = ING_SUFFIX_PATTERN.exec(lower);
  if (ingMatch !== null && ingMatch[1] !== undefined && ingMatch[1].length >= 2) {
    return finalizeVerbStem(ingMatch[1]);
  }

  const edMatch = ED_SUFFIX_PATTERN.exec(lower);
  if (edMatch !== null && edMatch[1] !== undefined && edMatch[1].length >= 2) {
    return finalizeVerbStem(edMatch[1]);
  }

  if (!NON_PLURAL_S_ENDINGS.test(lower)) {
    const pluralMatch = PLURAL_S_PATTERN.exec(lower);
    if (pluralMatch !== null && pluralMatch[1] !== undefined) {
      return pluralMatch[1];
    }
  }

  return lower;
}

/** Lemmatizes a token sequence deterministically. */
export function lemmatizeTokens(tokens: readonly string[]): readonly string[] {
  return tokens.map(lemmatizeToken);
}

/** Produces normalized text, tokens, and lemmas in one pass. */
export function analyzeText(text: string): NormalizedText {
  const normalized = normalizeText(text);
  const tokens = tokenizeText(normalized);
  const lemmas = lemmatizeTokens(tokens);
  return {
    raw: text,
    normalized,
    tokens,
    lemmas
  };
}
