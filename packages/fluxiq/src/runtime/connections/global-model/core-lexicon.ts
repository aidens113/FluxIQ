import type {
  ConceptLexiconEntry,
  LexiconPartOfSpeech,
  Polarity
} from "@fluxiq/contracts/connections";

interface LexiconEntryInput {
  readonly id: string;
  readonly concept: string;
  readonly surfaceForms: readonly string[];
  readonly polarity: Polarity;
  readonly partOfSpeech: LexiconPartOfSpeech;
  readonly matchWeight?: number;
  readonly negatesConcepts?: readonly string[];
  readonly synonyms?: readonly string[];
}

const OEWN_SOURCE = "oewn-curated";
const OEWN_LICENSE = "CC-BY-4.0";

function lexiconEntry(input: LexiconEntryInput): ConceptLexiconEntry {
  const entry: ConceptLexiconEntry = {
    id: input.id,
    concept: input.concept,
    surfaceForms: [...input.surfaceForms],
    polarity: input.polarity,
    partOfSpeech: input.partOfSpeech,
    layer: "l1_global",
    evidenceGrade: "linguistic_hypothesis",
    matchWeight: input.matchWeight ?? 1,
    source: OEWN_SOURCE,
    license: OEWN_LICENSE
  };
  if (input.negatesConcepts !== undefined && input.negatesConcepts.length > 0) {
    entry.negatesConcepts = [...input.negatesConcepts];
  }
  if (input.synonyms !== undefined && input.synonyms.length > 0) {
    entry.synonyms = [...input.synonyms];
  }
  return entry;
}

/**
 * Curated domain-neutral Open-English-WordNet-inspired task, control, and state lexicon
 * shipped in FluxIQ Global Model v0.
 */
export const CORE_LEXICON_ENTRIES: readonly ConceptLexiconEntry[] = [
  lexiconEntry({
    id: "l1.lex.add_to_cart",
    concept: "add_to_cart",
    surfaceForms: [
      "add to cart",
      "add to bag",
      "add to basket",
      "put in cart",
      "put in bag",
      "add to order",
      "order now",
      "buy now",
      "purchase now"
    ],
    synonyms: ["add item", "add to tote", "get now"],
    polarity: "positive",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.open_item",
    concept: "open_item",
    surfaceForms: [
      "open item",
      "view details",
      "see details",
      "more details",
      "show details",
      "open record",
      "view item",
      "inspect"
    ],
    synonyms: ["details", "learn more", "read more", "open"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.submit_form",
    concept: "submit_form",
    surfaceForms: [
      "submit",
      "submit form",
      "continue",
      "proceed",
      "save",
      "save changes",
      "send",
      "apply",
      "confirm details"
    ],
    synonyms: ["finish", "register"],
    polarity: "positive",
    partOfSpeech: "verb"
  }),
  lexiconEntry({
    id: "l1.lex.confirm_order",
    concept: "confirm_order",
    surfaceForms: [
      "place order",
      "complete purchase",
      "confirm order",
      "complete order",
      "finalize order",
      "submit order",
      "pay now",
      "confirm payment",
      "proceed to checkout",
      "checkout"
    ],
    synonyms: ["complete checkout", "confirm purchase"],
    polarity: "positive",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.available",
    concept: "available",
    surfaceForms: [
      "available",
      "in stock",
      "ready to ship",
      "available now",
      "in supply",
      "enabled",
      "active",
      "ready"
    ],
    synonyms: ["obtainable"],
    polarity: "positive",
    partOfSpeech: "adjective"
  }),
  lexiconEntry({
    id: "l1.lex.unavailable",
    concept: "unavailable",
    surfaceForms: [
      "unavailable",
      "out of stock",
      "sold out",
      "no stock",
      "currently unavailable",
      "temporarily unavailable",
      "not available",
      "discontinued",
      "disabled"
    ],
    synonyms: ["exhausted", "depleted", "no longer available"],
    polarity: "negative",
    partOfSpeech: "adjective",
    negatesConcepts: ["available"]
  }),
  lexiconEntry({
    id: "l1.lex.auth_gate",
    concept: "auth_gate",
    surfaceForms: [
      "authentication required",
      "auth required",
      "auth gate",
      "login required",
      "sign in required",
      "log in required",
      "sign in to continue",
      "log in to continue",
      "please sign in",
      "please log in",
      "enter credentials",
      "enter password",
      "enter verification code",
      "two factor authentication",
      "verify identity",
      "session expired",
      "access denied",
      "credential field"
    ],
    synonyms: [
      "authentication needed",
      "sign in to proceed",
      "log in to proceed",
      "multi factor authentication"
    ],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.next_batch",
    concept: "next_batch",
    surfaceForms: [
      "next",
      "next batch",
      "next group",
      "more",
      "older",
      "load more",
      "show more",
      "more items",
      "more results",
      "advance",
      "forward"
    ],
    synonyms: ["following", "more records", "more entries"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.non_batch_more",
    concept: "non_batch_more",
    surfaceForms: [
      "more info",
      "more information",
      "more details",
      "learn more",
      "read more",
      "view details",
      "more about",
      "more options"
    ],
    polarity: "negative",
    partOfSpeech: "phrase",
    negatesConcepts: ["next_batch"]
  }),
  lexiconEntry({
    id: "l1.lex.previous_batch",
    concept: "previous_batch",
    surfaceForms: [
      "previous",
      "prev",
      "previous batch",
      "previous group",
      "go back",
      "back",
      "prior"
    ],
    synonyms: ["earlier"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.search",
    concept: "search",
    surfaceForms: [
      "search",
      "find",
      "lookup",
      "look up",
      "query",
      "filter"
    ],
    synonyms: ["browse", "seek"],
    polarity: "neutral",
    partOfSpeech: "verb"
  }),
  lexiconEntry({
    id: "l1.lex.remove_item",
    concept: "remove_item",
    surfaceForms: [
      "remove",
      "remove item",
      "remove from cart",
      "remove from bag",
      "remove from basket",
      "delete",
      "discard",
      "clear",
      "empty cart"
    ],
    synonyms: ["drop", "take out"],
    polarity: "negative",
    partOfSpeech: "verb"
  }),
  lexiconEntry({
    id: "l1.lex.validation_error",
    concept: "validation_error",
    surfaceForms: [
      "validation error",
      "invalid",
      "field required",
      "missing required",
      "cannot be empty",
      "not valid",
      "fix errors",
      "incorrect value",
      "required field",
      "error"
    ],
    synonyms: ["must be filled", "please enter a valid", "submission failed"],
    polarity: "negative",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.order_confirmed",
    concept: "order_confirmed",
    surfaceForms: [
      "order confirmed",
      "thank you for your order",
      "purchase complete",
      "purchase confirmed",
      "order placed",
      "order complete",
      "confirmation number",
      "transaction complete",
      "successfully placed",
      "payment received"
    ],
    synonyms: ["receipt ready", "order received"],
    polarity: "positive",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.triage_flag",
    concept: "triage_flag",
    surfaceForms: [
      "flag",
      "flag item",
      "flag for review",
      "escalate",
      "mark urgent",
      "needs review",
      "priority review",
      "quarantine",
      "hold for review",
      "report issue",
      "triage"
    ],
    synonyms: ["mark suspicious", "raise alert"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.approve_item",
    concept: "approve_item",
    surfaceForms: [
      "approve",
      "accept",
      "clear item",
      "mark safe",
      "confirm valid"
    ],
    synonyms: ["pass", "resolve"],
    polarity: "positive",
    partOfSpeech: "verb"
  }),
  lexiconEntry({
    id: "l1.lex.reject_item",
    concept: "reject_item",
    surfaceForms: [
      "reject",
      "deny",
      "decline",
      "dismiss",
      "block"
    ],
    synonyms: ["archive", "refuse"],
    polarity: "negative",
    partOfSpeech: "verb"
  }),
  lexiconEntry({
    id: "l1.lex.cart_view",
    concept: "cart_view",
    surfaceForms: [
      "view cart",
      "view bag",
      "view basket",
      "my cart",
      "my bag",
      "shopping cart",
      "shopping bag",
      "shopping basket"
    ],
    synonyms: ["cart", "bag", "basket"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.sort_control",
    concept: "sort_control",
    surfaceForms: [
      "sort",
      "sort by",
      "sort order",
      "order by",
      "arrange by",
      "newest first",
      "oldest first",
      "highest first",
      "lowest first"
    ],
    synonyms: ["sort control", "rank by"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.search_input",
    concept: "search_input",
    surfaceForms: [
      "search box",
      "search field",
      "search input",
      "query field",
      "query input",
      "filter input",
      "lookup field"
    ],
    synonyms: ["find box", "search bar", "filter field"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.nav_section",
    concept: "nav_section",
    surfaceForms: [
      "section",
      "category",
      "menu item",
      "navigation section",
      "view switch",
      "directory section",
      "topic"
    ],
    synonyms: ["nav section", "channel", "feed", "index section"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.detail_target",
    concept: "detail_target",
    surfaceForms: [
      "detail",
      "details",
      "full record",
      "record details",
      "item details",
      "summary view",
      "entry details",
      "full entry"
    ],
    synonyms: ["detail target", "detail view", "inspect item"],
    polarity: "neutral",
    partOfSpeech: "phrase"
  }),
  lexiconEntry({
    id: "l1.lex.grid_container",
    concept: "grid_container",
    surfaceForms: [
      "grid",
      "data grid",
      "datagrid",
      "matrix",
      "sheet",
      "spreadsheet",
      "result grid",
      "record grid"
    ],
    synonyms: ["grid container", "tabular view", "columnar list"],
    polarity: "neutral",
    partOfSpeech: "noun"
  }),
  lexiconEntry({
    id: "l1.lex.record_row",
    concept: "record_row",
    surfaceForms: [
      "record row",
      "data row",
      "grid row",
      "row entry",
      "list record",
      "repeating row",
      "record card",
      "result entry"
    ],
    synonyms: ["row item", "entry row", "data entry"],
    polarity: "neutral",
    partOfSpeech: "noun"
  })
];
