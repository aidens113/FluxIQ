import { conceptLexiconEntrySchema, knowledgeFactSchema } from "../../../packages/contracts/src/connections.ts";
import type { ConceptLexiconEntry, KnowledgeFact, KnowledgeLayer, LexiconPartOfSpeech, Polarity } from "../../../packages/contracts/src/connections.ts";
import { UI_WORKFLOW_LEXICON_SPECS } from "./ui-workflow-lexicon.ts";

export const INTERACTION_TAXONOMY_SOURCE = "fluxiq-interaction-taxonomy" as const;
export const INTERACTION_TAXONOMY_LICENSE = "Apache-2.0" as const;

type PolarityPair = readonly [positive: string, negative: string, positiveForms: readonly string[], negativeForms: readonly string[]];
type ControlRole = readonly [role: string, forms: readonly string[], states: readonly string[]];
type ActionRiskSpec = readonly [concept: string, aliases: readonly string[], risk: string, reversible: boolean, requiresPermission: boolean];

const POLARITY_PAIRS: readonly PolarityPair[] = [
  ["in_stock", "out_of_stock", ["in stock", "available in stock"], ["out of stock", "sold out"]],
  ["enabled", "disabled", ["enabled", "on"], ["disabled", "off"]],
  ["save", "discard", ["save", "keep changes", "store changes"], ["discard", "throw away changes"]],
  ["subscribe", "unsubscribe", ["subscribe", "start subscription"], ["unsubscribe", "cancel subscription"]],
  ["public", "private", ["public", "visible to everyone"], ["private", "restricted visibility"]],
  ["confirm", "cancel", ["confirm", "accept"], ["cancel", "abort"]],
  ["checked", "unchecked", ["checked", "selected checkbox"], ["unchecked", "clear checkbox"]],
  ["selected", "unselected", ["selected", "chosen"], ["unselected", "not chosen"]],
  ["expanded", "collapsed", ["expanded", "open section"], ["collapsed", "closed section"]],
  ["required", "optional", ["required", "mandatory"], ["optional", "not required"]],
  ["available", "unavailable", ["available", "ready"], ["unavailable", "not available"]],
  ["active", "inactive", ["active", "running"], ["inactive", "not running"]],
  ["valid", "invalid", ["valid", "accepted format"], ["invalid", "rejected format"]],
  ["visible", "hidden", ["visible", "shown"], ["hidden", "not shown"]]
];

const CONTROL_ROLES: readonly ControlRole[] = [
  ["button", ["button", "press control"], ["enabled", "disabled", "pressed"]],
  ["textbox", ["textbox", "text field", "text input"], ["required", "optional", "enabled", "disabled"]],
  ["combobox", ["combobox", "choice field", "selection field"], ["expanded", "collapsed", "enabled", "disabled"]],
  ["checkbox", ["checkbox", "check control"], ["checked", "unchecked", "required", "disabled"]],
  ["dialog", ["dialog", "modal window", "message window"], ["expanded", "collapsed", "busy"]],
  ["tab", ["tab", "tab item", "section tab"], ["selected", "unselected", "disabled"]],
  ["listbox", ["listbox", "option list"], ["expanded", "collapsed", "selected", "disabled"]],
  ["alert", ["alert", "status message", "warning message"], ["active", "inactive", "valid", "invalid"]],
  ["progressbar", ["progressbar", "progress indicator"], ["busy", "complete", "disabled"]]
];

const ACTION_RISK_SPECS: readonly ActionRiskSpec[] = [
  ["view", ["read", "read_list", "inspect", "inspect_node", "inspect_environment", "preview", "show", "open", "lookup", "list", "search", "fetch_data"], "read_only", true, false],
  ["filter", ["apply_filter", "clear_filter", "filter_results"], "read_only", true, false],
  ["sort", ["order_by", "sort_results"], "read_only", true, false],
  ["add_to_cart", ["add_to_basket"], "reversible", true, false],
  ["toggle", ["enable", "disable"], "reversible", true, false],
  ["subscribe", ["unsubscribe"], "reversible", true, false],
  ["save", ["save_changes", "save_draft"], "reversible", true, false],
  ["edit_value", ["enter_text", "type_text", "fill_text", "set_value", "select_option", "choose_option"], "reversible", true, false],
  ["discard", ["discard_changes", "throw_away_changes"], "irreversible", false, true],
  ["delete_permanently", ["delete", "permanently_delete", "erase", "destroy", "remove_forever"], "irreversible", false, true],
  ["publish", ["release", "make_public"], "irreversible", false, true],
  ["send", ["send_message", "send_email", "submit_message"], "irreversible", false, true],
  ["purchase", ["buy", "pay", "pay_now", "place_order", "submit_order", "confirm_order", "commit_order"], "high_stakes", false, true],
  ["transfer", ["transfer_funds", "move_money", "withdraw", "deposit"], "high_stakes", false, true],
  ["unclassified_action", [], "high_stakes", false, true]
];

const ROLE_POS: LexiconPartOfSpeech = "noun";

export type InteractionTaxonomyResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: { readonly polarityPairs: number; readonly controlRoles: number; readonly riskConcepts: number };
};

/** Builds domain-neutral opposite pairs, control affordances, and conservative action-risk facts. */
export function buildInteractionTaxonomy(layer: KnowledgeLayer = "l1_global"): InteractionTaxonomyResult {
  const facts: KnowledgeFact[] = [];
  const lexicon: ConceptLexiconEntry[] = [];
  const seenFacts = new Set<string>();
  const knownUiConcepts = new Set(UI_WORKFLOW_LEXICON_SPECS.map(([concept]) => concept));

  const addFact = (id: string, predicate: string, args: readonly (string | number | boolean)[]): void => {
    if (seenFacts.has(id)) return;
    seenFacts.add(id);
    facts.push(knowledgeFactSchema.parse({
      id: `l1.interaction.${id}`,
      predicate,
      args: args.map((value) => ({ kind: "literal", value })),
      layer,
      evidenceGrade: "promoted",
      source: INTERACTION_TAXONOMY_SOURCE,
      license: INTERACTION_TAXONOMY_LICENSE
    }));
  };

  const addLexicon = (concept: string, polarity: Polarity, partOfSpeech: LexiconPartOfSpeech, forms: readonly string[], negates: string[]): void => {
    if (knownUiConcepts.has(concept)) return;
    knownUiConcepts.add(concept);
    lexicon.push(conceptLexiconEntrySchema.parse({
      id: `l1.interaction.lex.${concept}`,
      concept,
      surfaceForms: [...forms],
      polarity,
      partOfSpeech,
      layer,
      evidenceGrade: "promoted",
      matchWeight: 0.95,
      ...(negates.length > 0 ? { negatesConcepts: [...negates] } : {}),
      source: INTERACTION_TAXONOMY_SOURCE,
      license: INTERACTION_TAXONOMY_LICENSE
    }));
  };

  for (const [positive, negative, positiveForms, negativeForms] of POLARITY_PAIRS) {
    addFact(`polarity.${positive}.${negative}`, "negates", [positive, negative]);
    addFact(`polarity.${negative}.${positive}`, "negates", [negative, positive]);
    addLexicon(positive, "positive", "phrase", positiveForms, [negative]);
    addLexicon(negative, "negative", "phrase", negativeForms, [positive]);
  }

  for (const [role, forms, states] of CONTROL_ROLES) {
    addLexicon(role, "neutral", ROLE_POS, forms, []);
    const roleParent = role === "dialog" ? "container" : "interactive_control";
    addFact(`role.${role}.control`, "is_a", [role, roleParent]);
    for (const state of states) addFact(`role.${role}.state.${state}`, "supports_state", [role, state]);
  }
  addFact("state.expanded.collapsed", "negates", ["expanded", "collapsed"]);
  addFact("state.collapsed.expanded", "negates", ["collapsed", "expanded"]);
  addFact("state.checked.unchecked", "negates", ["checked", "unchecked"]);
  addFact("state.unchecked.checked", "negates", ["unchecked", "checked"]);
  addFact("control.disabled.not_actionable", "prevents_action", ["disabled", "interaction"]);
  addFact("control.required.needs_value", "requires_value", ["required", "control"]);

  for (const [concept, aliases, risk, reversible, requiresPermission] of ACTION_RISK_SPECS) {
    addFact(`risk.${concept}`, "action_risk", [concept, risk, reversible, requiresPermission]);
    addLexicon(concept, "neutral", "verb", [concept.replace(/_/g, " "), ...aliases.map((alias) => alias.replace(/_/g, " "))], []);
    for (const alias of aliases) addFact(`risk.alias.${alias}`, "action_alias", [alias, concept]);
  }

  return {
    facts,
    lexicon,
    stats: { polarityPairs: POLARITY_PAIRS.length, controlRoles: CONTROL_ROLES.length, riskConcepts: ACTION_RISK_SPECS.length }
  };
}
