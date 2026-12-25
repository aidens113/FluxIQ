import type { JsonValue } from "@fluxiq/contracts/core";

export const DEFAULT_EXTRACTION_FIELDS: readonly string[] = ["id", "label", "status", "category"];

const DISMISS_VERB_RE = /\b(?:dismiss|close|hide|skip|decline|shut|clear|acknowledge|accept)\b/iu;
const OVERLAY_NOUN_RE = /\b(?:banner|modal|popup|pop-up|overlay|dialog|notice|prompt|alert|toast|cookie|consent|interstitial|notification)\b/iu;

const EXTRACT_VERB_RE = /\b(?:extract|list|collect|read|fetch|export|gather|scrape|dump|pull|grab|show|retrieve|display|get)\b/iu;
const RECORD_NOUN_RE = /\b(?:records?|items?|products?|entries|entry|rows?|listings?|results?|table|directory|catalog|incidents?|orders?|users?|members?|accounts?|articles?|posts?|files?|data)\b/iu;

const ADD_TO_CART_RE =
  /\b(?:add|put|drop|place)\b.{0,48}\b(?:to|in|into)\s+(?:my\s+|the\s+|a\s+)?(?:cart|bag|basket|tote|order)\b/iu;
const PURCHASE_VERB_RE = /\b(?:buy|order|purchase|acquire)\b/iu;
const CONFIRM_ORDER_RE =
  /\b(?:place|complete|confirm|finalize|commit|submit)\s+(?:the\s+|my\s+|this\s+|an?\s+)?(?:order|purchase|transaction|payment)\b|\b(?:pay\s+now|checkout|check\s+out|complete\s+checkout)\b/iu;

const DELETE_VERB_RE = /\b(?:permanently\s+)?(?:delete|erase|destroy|wipe|purge|remove)\b/iu;
const DELETE_TARGET_RE =
  /\b(?:account|profile|project|workspace|record|records|item|items|file|files|post|posts|article|articles|message|messages|data|database|entry|entries|repository|folder|user|member|team|organization|listing|order)\b/iu;
const REMOVE_FROM_CART_RE = /\b(?:from\s+(?:my\s+|the\s+)?(?:cart|bag|basket|tote))\b/iu;

const PUBLISH_VERB_RE = /\b(?:publish|deploy|release|broadcast)\b|\bgo\s+live\b/iu;
const PUBLISH_TARGET_RE =
  /\b(?:post|article|draft|page|site|app|application|release|update|changes?|content|document|entry|report|video|announcement|production|live)\b/iu;

const FORM_SUBMIT_VERB_RE = /\b(?:fill|complete|enter|type|provide|supply|update|submit|register|sign\s+up|signup|send|save)\b/iu;
const FORM_NOUN_RE = /\b(?:form|request|intake|application|submission|dispatch|registration|survey|questionnaire|profile|details)\b/iu;

const RESTRICTED_VERB_RE = /\b(?:open|access|unlock|verify|view|inspect)\b/iu;
const RESTRICTED_NOUN_RE = /\b(?:restricted|protected|verified|dossier|ledger|confidential)\b/iu;

const NAVIGATE_VERB_RE =
  /\b(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to|view|show\s+me)\b/iu;
const SECTION_TARGET_RE =
  /\b(?:open|go\s+to|navigate\s+to|visit|head\s+to|switch\s+to|jump\s+to|take\s+me\s+to|bring\s+me\s+to|view|show\s+me)\s+(?:the\s+|my\s+)?([a-z][a-z0-9\s-]{1,40}?)(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|$))/iu;

const KNOWN_SECTION_WORDS = new Set([
  "settings", "account", "profile", "signup", "sign-up", "login", "sign-in",
  "signin", "dashboard", "billing", "home", "cart", "bag", "basket", "checkout",
  "inbox", "messages", "notifications", "reports", "analytics", "help", "support",
  "pricing", "catalog", "store", "orders", "history", "preferences", "security",
  "team", "workspace", "panel", "screen", "section", "page", "overview", "docs",
  "documentation", "admin", "console", "directory", "menu", "plans",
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

/** Extracts a normalized destination section identifier from navigation phrasing. */
export function extractSectionTarget(text: string): string | undefined {
  const match = SECTION_TARGET_RE.exec(text);
  const raw = match?.[1]?.trim().toLowerCase();
  if (raw === undefined || raw.length === 0) return undefined;
  const cleaned = raw.replace(/\s+(?:page|screen|view|panel|section|tab)$/iu, "").trim();
  if (KNOWN_SECTION_WORDS.has(raw) || KNOWN_SECTION_WORDS.has(cleaned)) {
    return cleaned.replace(/\s+/gu, "_");
  }
  if (/\b(?:page|screen|view|panel|section|dashboard|settings|account|profile|billing|signup|login|portal|console|overview|directory)\b/iu.test(raw)) {
    return cleaned.replace(/\s+/gu, "_");
  }
  return undefined;
}

/** Returns whether extracted input bindings include at least one structured form field. */
export function hasFormFieldBindings(bindings: Readonly<Record<string, JsonValue>>): boolean {
  return FORM_FIELD_KEYS.some((key) => Object.hasOwn(bindings, key));
}
