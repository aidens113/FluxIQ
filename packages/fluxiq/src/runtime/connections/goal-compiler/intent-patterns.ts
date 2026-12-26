import type { JsonValue } from "@fluxiq/contracts/core";

export const DEFAULT_EXTRACTION_FIELDS: readonly string[] = ["id", "label", "status", "category"];

const DISMISS_VERB_RE = /\b(?:dismiss|close|hide|skip|decline|shut|clear|acknowledge|accept)\b/iu;
const OVERLAY_NOUN_RE = /\b(?:banner|modal|popup|pop-up|overlay|dialog|notice|prompt|alert|toast|cookie|consent|interstitial|notification)\b/iu;

const EXTRACT_VERB_RE = /\b(?:extract|list|collect|read|fetch|export|gather|scrape|dump|pull|grab|show|retrieve|display|get|return|give|provide|output|report|capture|compile)\b/iu;
const RECORD_NOUN_RE = /\b(?:records?|items?|products?|entries|entry|rows?|listings?|cards?|tiles?|blocks?|results?|table|grid|directory|catalog|incidents?|orders?|users?|members?|accounts?|articles?|posts?|stories|story|papers?|missions?|repos?|repositories|repository|packages?|crates?|questions?|books?|methods?|quests?|threads?|topics?|submissions?|links?|projects?|releases?|issues?|comments?|reviews?|offers?|deals?|guides?|libraries|library|files?|data|jobs?|roles?|positions?|openings?|faculty|apartments?|rentals?|propert(?:y|ies)|vehicles?|auctions?|shoes?|games?|models?|compan(?:y|ies)|employers?)\b/iu;

const ADD_TO_CART_RE =
  /\b(?:add|put|drop|place)\b.{0,48}\b(?:to|in|into)\s+(?:my\s+|the\s+|a\s+)?(?:cart|bag|basket|tote|order)\b/iu;
const PURCHASE_VERB_RE = /\b(?:buy|order|purchase|acquire)\b/iu;
const NON_PURCHASE_ORDER_RE =
  /\b(?:in\s+(?:the\s+)?(?:(?:page|batch|slice|source|original|list|ranked|rank|display|reverse|alphabetical|chronological|same|ascending|descending|sort|result|results|search|default|current|existing|given|shown|returned|collected|extracted|table|row|record|card|listing|entry|item|numeric|natural|reading|appearance)\s+)*order|order(?:ed|ing)?\s+(?:by|from|asc|ascending|desc|descending|newest|oldest|highest|lowest|a\s+to\s+z|z\s+to\s+a)|(?:sort|display|list|return|keep|preserv(?:e|ing)|maintain(?:ing)?|retain(?:ing)?)(?:\s+(?:the|its))?(?:\s+(?:page|batch|slice|source|original|list|ranked|rank|display|reverse|alphabetical|chronological|same|result|results|search|default|table|row|record|card|listing|entry|item|numeric|natural|reading|appearance))*\s+order|(?:page|batch|slice|rank|source|original|alphabetical|chronological|reverse|ascending|descending|result|search|default|reading|appearance|table)\s+order|order\s+(?:of|to|id|number|date|history|status|total|summary|details?)|in\s+order\s+to|(?:put|place)\s+(?:them|it|these|results?|items?)?\s*in\s+order|my\s+orders?)\b/giu;
const CONFIRM_ORDER_RE =
  /\b(?:place|complete|confirm|finalize|commit|submit)\s+(?:the\s+|my\s+|this\s+|an?\s+)?(?:order|purchase|transaction|payment)\b|\b(?:pay\s+now|checkout|check\s+out|complete\s+checkout)\b/iu;

const DELETE_VERB_RE = /\b(?:permanently\s+)?(?:delete|erase|destroy|wipe|purge|remove)\b/iu;
const DELETE_TARGET_RE =
  /\b(?:account|profile|project|workspace|record|records|item|items|file|files|post|posts|article|articles|message|messages|data|database|entry|entries|repository|folder|user|member|team|organization|listing|order)\b/iu;
const REMOVE_FROM_CART_RE = /\b(?:from\s+(?:my\s+|the\s+)?(?:cart|bag|basket|tote))\b/iu;

const PUBLISH_VERB_RE = /\b(?:publish|deploy|release|broadcast)\b|\bgo\s+live\b/iu;
const NON_PUBLISH_NOUN_PHRASE_RE =
  /\brelease\s+(?:groups?|search(?:es)?|tables?|lists?|catalogs?|entries|items?|cards?|listings?|records?|rows?|types?|formats?|dates?|notes?|history|versions?|cycles?|tags?|pages?|schedules?|candidates?|years?|months?|days?|times?|numbers?|branch(?:es)?|status(?:es)?|logs?|info|information|metadata|summary|summaries|id|ids)\b|\b(?:vinyl|album|music|audio|software|package|app|product|press|official|the|a|an|this|that|its|their|latest|new|first|last|next|each|every|by|of|for)\s+release\b/giu;
const PUBLISH_TARGET_RE =
  /\b(?:post|article|draft|page|site|app|application|release|update|changes?|content|document|entry|report|video|announcement|production|live)\b/iu;

const FORM_SUBMIT_VERB_RE = /\b(?:fill|complete|enter|type|provide|supply|update|submit|register|sign\s+up|signup|send|save)\b/iu;
const FORM_NOUN_RE = /\b(?:form|request|intake|application|submission|dispatch|registration|survey|questionnaire|profile|details)\b/iu;

const RESTRICTED_VERB_RE = /\b(?:open|access|unlock|verify|view|inspect)\b/iu;
const RESTRICTED_NOUN_RE = /\b(?:restricted|protected|verified|dossier|ledger|confidential)\b/iu;

const NAVIGATE_VERB_RE =
  /\b(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to|view|show\s+me)\b/iu;
const SECTION_TARGET_RE =
  /\b(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to|view|show\s+me|locate|find)\s+(?:the\s+|my\s+)?(?:([a-z0-9-]+(?:\.[a-z0-9-]+)+)\s+)?(?:letter\s+)?(?:'([^']+)'|"([^"]+)"|([a-zA-Z][a-zA-Z0-9\s'’&-]{1,56}?))(?:\s*\(\s*([^)]{1,32})\s*\))?(?:\s+(?:topics?|subject|recipes?|jobs?|travel\s+guide)\s+(?:section|page|view|category|article)|\s+(?:section|page|screen|view|panel|tab|module|link|category|leaderboard|chapter|list|hub|guide|article|table))?(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|\bwith\b|\bwhere\b|\bwhose\b|\bfrom\b|\breturn|\bgive|\bprovide|\bextract|\blist|\bcollect|\bscrape|\bsort|\border|\bfilter|$))/iu;

const KNOWN_SECTION_WORDS = new Set([
  "settings", "account", "profile", "signup", "sign-up", "login", "sign-in",
  "signin", "dashboard", "billing", "home", "cart", "bag", "basket", "checkout",
  "inbox", "messages", "notifications", "reports", "analytics", "help", "support",
  "pricing", "catalog", "store", "orders", "history", "preferences", "security",
  "team", "workspace", "panel", "screen", "section", "page", "overview", "docs",
  "documentation", "admin", "console", "directory", "menu", "plans", "article",
  "quests", "active", "show", "ask", "new", "newest", "top", "best",
  "account settings", "signup page", "login page", "settings page", "home page",
  "billing page", "profile page", "dashboard page", "help center", "support page",
  "cart page", "checkout page", "order history", "orders page", "team settings"
]);

const SEARCH_VERB_RE = /\b(?:search(?:\s+for)?|look\s*up|lookup|query|find)\b/iu;
const TRIAGE_VERB_RE = /\b(?:flag|triage|escalate)\b/iu;
const APPROVE_VERB_RE = /\b(?:approve|clear\s+item|mark\s+safe)\b/iu;
const REJECT_VERB_RE = /\b(?:reject|deny|decline)\b/iu;

const VAGUE_ACTION_ONLY_RE =
  /^(?:please\s+)?(?:do|make|fix|handle|help|deal\s+with|take\s+care\s+of|sort\s+out|work\s+on|run|check|process|update|change|manage|pick|choose|select|get|grab|find|buy|order|open|go|search|delete|remove|submit|click|press|tap|save|close|show|read|view|use)(?:\s+(?:me|it|this|that|them|those|these|there|here|something|anything|stuff|things?|the\s+thing|one|a\s+good\s+one|something\s+nice|something\s+good|something\s+cool|the\s+best\s+thing|the\s+best\s+one))?(?:\s+please)?[.!?]*$/iu;

const QUESTION_OPINION_RE =
  /^(?:what|which|who|where|when|why|how|should|could|would|can\s+you\s+explain|do\s+you\s+think|is\s+it|are\s+there)\b.*\?$/iu;

const UNSUPPORTED_CREATIVE_RE =
  /\b(?:write|compose|draft|create|generate|make|tell|invent|brainstorm|imagine|design|draw|paint|sketch|explain|summarize|describe|refactor|debug|translate)\b.{0,48}\b(?:poem|haiku|story|song|lyrics|joke|essay|novel|limerick|rap|logo|artwork|painting|slogan|motto|meme|recipe|nicer|prettier|cooler|more\s+aesthetic|better\s+looking|look\s+nicer|look\s+better|quantum|history|philosophy|physics|codebase)\b/iu;

export const CONSTRAINED_ITEM_DESCRIPTOR_SKIP = new Set([
  "available", "stock", "price", "priced", "under", "below", "over", "above",
  "cart", "bag", "basket", "order", "store", "shop", "catalog", "page",
  "section", "table", "list", "rows", "row", "all", "results", "result",
  "form", "fields", "field", "email", "name", "plan", "terms", "submit",
  "accept", "agree", "choose", "select", "search", "find", "pick", "add",
  "put", "buy", "purchase", "filter", "sort", "extract", "read", "collect",
  "with", "that", "from", "into", "then", "also", "want", "need", "like",
  "just", "only", "very", "really", "actually", "please", "nice", "good",
  "cool", "great", "best", "thing", "stuff", "something", "anything"
]);

const FORM_FIELD_KEYS = [
  "email", "phone", "name", "username", "requester", "department",
  "notes", "plan", "tier", "role", "company", "city", "zip",
  "country", "address", "title", "subject", "message", "comment",
  "acceptTerms", "acceptPrivacy", "subscribe", "text"
] as const;

/** Structured intent-pattern bundle used internally by `parse-english-goal.ts`. */
export const ENGLISH_GOAL_PATTERNS = {
  dismissVerb: DISMISS_VERB_RE,
  overlayNoun: OVERLAY_NOUN_RE,
  extractVerb: EXTRACT_VERB_RE,
  recordNoun: RECORD_NOUN_RE,
  addToCart: ADD_TO_CART_RE,
  purchaseVerb: PURCHASE_VERB_RE,
  confirmOrder: CONFIRM_ORDER_RE,
  deleteVerb: DELETE_VERB_RE,
  deleteTarget: DELETE_TARGET_RE,
  removeFromCart: REMOVE_FROM_CART_RE,
  publishVerb: PUBLISH_VERB_RE,
  publishTarget: PUBLISH_TARGET_RE,
  formSubmitVerb: FORM_SUBMIT_VERB_RE,
  formNoun: FORM_NOUN_RE,
  restrictedVerb: RESTRICTED_VERB_RE,
  restrictedNoun: RESTRICTED_NOUN_RE,
  navigateVerb: NAVIGATE_VERB_RE,
  searchVerb: SEARCH_VERB_RE,
  triageVerb: TRIAGE_VERB_RE,
  approveVerb: APPROVE_VERB_RE,
  rejectVerb: REJECT_VERB_RE,
  vagueActionOnly: VAGUE_ACTION_ONLY_RE,
  questionOpinion: QUESTION_OPINION_RE,
  unsupportedCreative: UNSUPPORTED_CREATIVE_RE
} as const;

/** Extracts the target noun for delete or publish intent frames. */
export function extractActionTarget(
  text: string,
  verbRe: RegExp,
  targetRe: RegExp
): string | undefined {
  const withoutVerb = text.replace(verbRe, " ");
  const targetMatch = targetRe.exec(withoutVerb);
  return targetMatch?.[0]?.toLowerCase().trim();
}

const QUOTED_LITERAL_RE = /"[^"]*"|(?<![a-zA-Z0-9])'[^']*'(?![a-zA-Z0-9])/gu;

/** Returns true only when text contains a genuine purchase verb (never quoted literals, `"in page order"`, `"in result order"`, or `"order by"`). */
export function hasPurchaseVerb(text: string): boolean {
  const scrubbed = text.replace(QUOTED_LITERAL_RE, " ").replace(NON_PURCHASE_ORDER_RE, " ");
  return PURCHASE_VERB_RE.test(scrubbed);
}

/** Returns true only when text contains a genuine publish/deploy/release verb and a distinct target noun (never noun modifiers like `"release date"`). */
export function hasPublishIntent(text: string): boolean {
  const scrubbed = text.replace(NON_PUBLISH_NOUN_PHRASE_RE, " ");
  if (!PUBLISH_VERB_RE.test(scrubbed)) return false;
  const withoutVerb = scrubbed.replace(PUBLISH_VERB_RE, " ");
  return PUBLISH_TARGET_RE.test(withoutVerb);
}

/** Returns true when text contains a genuine lasting delete/remove verb targeting a resource (never cart removal or noun modifiers). */
export function hasDeleteIntent(text: string): boolean {
  if (REMOVE_FROM_CART_RE.test(text)) return false;
  if (!DELETE_VERB_RE.test(text)) return false;
  const withoutVerb = text.replace(DELETE_VERB_RE, " ");
  return DELETE_TARGET_RE.test(withoutVerb);
}

/** Structured details extracted from a navigation clause. */
export type ParsedSectionTarget = {
  readonly section: string;
  readonly label: string;
  readonly siteHint?: string;
  readonly sectionLabel?: string;
  readonly matchStart: number;
  readonly matchEnd: number;
};

const TRAILING_CONTAINER_NOUNS_RE =
  /(?:\s+(?:topics?|subject|recipes?|jobs?|travel\s+guide))?(?:\s+(?:article|section|page|screen|view|panel|tab|listing|module|link|category|leaderboard|chapter|list|hub|guide|table))+$/iu;

/** Extracts normalized section identifier, clean display label, optional site host, and optional alias label. */
export function extractSectionTargetDetails(text: string): ParsedSectionTarget | undefined {
  const match = SECTION_TARGET_RE.exec(text);
  if (match === null || match.index === undefined) return undefined;
  const fullMatch = match[0];
  const isFindOrLocate = /^(?:find|locate)\b/iu.test(fullMatch.trim());
  const siteHint = match[1]?.trim();
  const quoted = (match[2] ?? match[3])?.trim();
  const unquoted = match[4]?.trim();
  const aliasLabel = match[5]?.trim();
  const rawDisplayRaw = (quoted ?? unquoted ?? "").trim();
  const rawDisplay = quoted === undefined
    ? rawDisplayRaw.replace(/^(?:the\s+)?['"]([^'"]+)['"](?:\s+[a-zA-Z]+)?$/u, "$1").trim()
    : rawDisplayRaw;
  if (rawDisplay.length === 0) return undefined;
  const strippedDisplay = rawDisplay.replace(TRAILING_CONTAINER_NOUNS_RE, "").trim();
  const displayLabel = strippedDisplay.length > 0 ? strippedDisplay : rawDisplay;
  const rawLower = rawDisplay.toLowerCase();
  const cleanedLower = displayLabel.toLowerCase();
  const hasExplicitContainerWord =
    /\b(?:section|page|screen|view|panel|tab|listing|dashboard|settings|account|profile|billing|signup|login|portal|console|overview|directory|article|module|link|category|leaderboard|chapter|list|hub|guide|table)\b/iu.test(
      fullMatch
    );
  const isNonNavObject =
    /^(?:the\s+)?(?:first|top|main|summary|table\s+of|matching|listed)\b/iu.test(rawDisplay) ||
    /\b(?:table|list)\s+of\b/iu.test(rawDisplay);
  if (isFindOrLocate && (isNonNavObject || (quoted === undefined && !/\b(?:section|category|leaderboard|chapter|module|hub|view|tab)\b/iu.test(fullMatch)))) {
    return undefined;
  }
  const explicitlyMarkedSection =
    quoted !== undefined ||
    hasExplicitContainerWord;
  if (!KNOWN_SECTION_WORDS.has(rawLower) && !KNOWN_SECTION_WORDS.has(cleanedLower) && !explicitlyMarkedSection) {
    return undefined;
  }
  const section = cleanedLower.replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
  if (section.length === 0) return undefined;
  return {
    section,
    label: displayLabel,
    ...(siteHint !== undefined && siteHint.length > 0 ? { siteHint } : {}),
    ...(aliasLabel !== undefined && aliasLabel.length > 0 ? { sectionLabel: aliasLabel } : {}),
    matchStart: match.index,
    matchEnd: match.index + fullMatch.length
  };
}

/** Extracts a normalized destination section identifier from navigation phrasing. */
export function extractSectionTarget(text: string): string | undefined {
  return extractSectionTargetDetails(text)?.section;
}

/** Returns whether extracted input bindings include at least one structured form field. */
export function hasFormFieldBindings(bindings: Readonly<Record<string, JsonValue>>): boolean {
  return FORM_FIELD_KEYS.some((key) => Object.hasOwn(bindings, key));
}
