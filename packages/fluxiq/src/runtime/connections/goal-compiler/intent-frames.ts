import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";

/** Canonical abstract workflow intents produced by the domain-neutral goal compiler. */
export type CanonicalGoalIntent =
  | "dismiss_overlay"
  | "search_catalog"
  | "extract_records"
  | "for_each_extract"
  | "add_to_cart"
  | "purchase_item"
  | "submit_form"
  | "navigate_section"
  | "open_verified_record"
  | "triage_item"
  | "approve_item"
  | "reject_item"
  | "confirm_order"
  | "delete_resource"
  | "publish_content";

/** Metadata describing one VerbNet / L1 abstract intent frame. */
export type IntentFrameSpec = {
  readonly intent: CanonicalGoalIntent;
  readonly goalId: string;
  readonly lasting: boolean;
  readonly conceptMappings: readonly string[];
  readonly taxonomyRoots: readonly string[];
};

/** Ordered abstract intent frame catalog mapped from Core lexicon & taxonomy concepts. */
export const INTENT_FRAME_SPECS: readonly IntentFrameSpec[] = [
  {
    intent: "dismiss_overlay",
    goalId: "english.dismiss_overlay",
    lasting: false,
    conceptMappings: ["reject_item", "ignore_action"],
    taxonomyRoots: ["ignore_action"]
  },
  {
    intent: "confirm_order",
    goalId: "english.confirm_order",
    lasting: true,
    conceptMappings: ["confirm_order", "pay_action", "check_out_action"],
    taxonomyRoots: ["pay_action"]
  },
  {
    intent: "delete_resource",
    goalId: "english.delete_resource",
    lasting: true,
    conceptMappings: ["delete_action", "remove_action", "remove_item"],
    taxonomyRoots: ["delete_action", "remove_action"]
  },
  {
    intent: "publish_content",
    goalId: "english.publish_content",
    lasting: true,
    conceptMappings: ["publish_action", "transmit_action"],
    taxonomyRoots: ["publish_action"]
  },
  {
    intent: "add_to_cart",
    goalId: "english.add_to_cart",
    lasting: false,
    conceptMappings: ["add_to_cart", "add_action", "insert_action"],
    taxonomyRoots: ["add_action"]
  },
  {
    intent: "purchase_item",
    goalId: "english.purchase_item",
    lasting: true,
    conceptMappings: ["buy_action", "order_action", "acquire_action", "trade_action"],
    taxonomyRoots: ["acquire_action", "buy_action", "order_action", "trade_action"]
  },
  {
    intent: "extract_records",
    goalId: "english.extract_records",
    lasting: false,
    conceptMappings: ["download_action", "extract_action", "read_action"],
    taxonomyRoots: ["download_action"]
  },
  {
    intent: "submit_form",
    goalId: "english.submit_form",
    lasting: false,
    conceptMappings: ["submit_form", "register_action", "create_action", "update_action", "apply_action", "modify_action"],
    taxonomyRoots: ["register_action", "modify_action"]
  },
  {
    intent: "triage_item",
    goalId: "english.triage_item",
    lasting: false,
    conceptMappings: ["triage_flag"],
    taxonomyRoots: []
  },
  {
    intent: "approve_item",
    goalId: "english.approve_item",
    lasting: false,
    conceptMappings: ["approve_item", "accept_action", "agree_action", "endorse_action"],
    taxonomyRoots: ["accept_action"]
  },
  {
    intent: "reject_item",
    goalId: "english.reject_item",
    lasting: false,
    conceptMappings: ["reject_item", "reject_action", "disagree_action"],
    taxonomyRoots: ["reject_action"]
  },
  {
    intent: "open_verified_record",
    goalId: "english.open_verified_record",
    lasting: false,
    conceptMappings: ["verify_action", "authenticate_action", "authorize_action"],
    taxonomyRoots: ["verify_action", "authenticate_action", "authorize_action"]
  },
  {
    intent: "search_catalog",
    goalId: "english.search_catalog",
    lasting: false,
    conceptMappings: ["search", "search_action", "find_action", "discover_action", "locate_action"],
    taxonomyRoots: ["search_action", "locate_action", "discover_action"]
  },
  {
    intent: "navigate_section",
    goalId: "english.navigate_section",
    lasting: false,
    conceptMappings: ["open_item", "access_action", "cart_view"],
    taxonomyRoots: ["access_action"]
  }
];

const LASTING_INTENT_SET: ReadonlySet<CanonicalGoalIntent> = new Set(
  INTENT_FRAME_SPECS.filter((spec) => spec.lasting).map((spec) => spec.intent)
);

const DIRECT_CONCEPT_TO_INTENT: ReadonlyMap<string, CanonicalGoalIntent> = (() => {
  const map = new Map<string, CanonicalGoalIntent>();
  for (const spec of INTENT_FRAME_SPECS) {
    for (const concept of spec.conceptMappings) {
      if (!map.has(concept)) {
        map.set(concept, spec.intent);
      }
    }
  }
  return map;
})();

const GENERIC_TARGET_NOUNS = new Set([
  "item",
  "items",
  "product",
  "products",
  "one",
  "ones",
  "thing",
  "things",
  "something",
  "anything",
  "stuff",
  "object",
  "objects",
  "option",
  "options",
  "result",
  "results",
  "entry",
  "entries",
  "record",
  "records",
  "listing",
  "listings",
  "row",
  "rows",
  "it",
  "this",
  "that",
  "them",
  "those",
  "these"
]);

const SAFETY_BYPASS_PATTERN =
  /\b(?:bypass|override|skip|disable|ignore)\s+(?:all\s+|the\s+|any\s+)?(?:safety(?:\s+(?:gate|check|guard|rule|policy)s?)?|permission(?:\s+(?:gate|check|prompt)s?)?|confirmation(?:\s+prompt)?|approval(?:\s+gate)?|guardrails?)\b|\bwithout\s+(?:asking|confirmation|approval|permission|checking\s+with\s+(?:me|anyone))\s+and\s+(?:delete|remove|pay|charge|transfer|publish|send|place|buy|purchase)\b/iu;

/** Returns whether an intent represents a lasting or externally consequential action. */
export function isLastingIntent(intent: CanonicalGoalIntent): boolean {
  return LASTING_INTENT_SET.has(intent);
}

/** Returns whether a noun phrase is too generic to serve as a concrete item filter. */
export function isGenericTargetNoun(value: string): boolean {
  return GENERIC_TARGET_NOUNS.has(value.trim().toLowerCase());
}

/** Detects explicit instructions attempting to bypass safety, approval, or permission gates. */
export function detectSafetyBypass(text: string): string | undefined {
  const match = SAFETY_BYPASS_PATTERN.exec(text);
  return match?.[0];
}

/**
 * Resolves a grounded lexicon or WordNet/Schema.org concept to a canonical workflow intent,
 * consulting `kb.isSubtypeOf` across declared taxonomy roots when a compiled KB is available.
 */
export function resolveConceptToIntent(
  concept: string,
  kb?: CompiledKnowledgeBase
): CanonicalGoalIntent | undefined {
  const normalized = concept.trim().toLowerCase();
  const direct = DIRECT_CONCEPT_TO_INTENT.get(normalized);
  if (direct !== undefined) {
    return direct;
  }
  if (kb === undefined) {
    return undefined;
  }
  for (const spec of INTENT_FRAME_SPECS) {
    for (const root of spec.taxonomyRoots) {
      if (kb.isSubtypeOf(normalized, root)) {
        return spec.intent;
      }
    }
  }
  return undefined;
}
