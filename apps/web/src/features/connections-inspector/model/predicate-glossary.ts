import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  MethodStep,
  TransitionActionSpec,
  TransitionExpectation,
  TruthValue
} from "fluxiq/connections/inspector";

export type PredicateDefinition = {
  readonly predicate: string;
  readonly category: "Observation" | "Derived Fact" | "Taxonomy" | "Linguistic";
  readonly summary: string;
  readonly signature: string;
  readonly example: string;
};

export type SyntaxGuideEntry = {
  readonly token: string;
  readonly label: string;
  readonly explanation: string;
  readonly example: string;
};

export const SYNTAX_GLOSSARY: readonly SyntaxGuideEntry[] = [
  {
    token: "?name:type",
    label: "Typed Variable",
    explanation: "A placeholder bound during symbolic matching. The suffix after ':' constrains its type (nodeId, number, string, concept).",
    example: "?node:nodeId, ?amount:number"
  },
  {
    token: '"value"',
    label: "Literal Constant",
    explanation: "An exact fixed string, number, or boolean value required by the rule or fact.",
    example: '"available", "negative", 4.5'
  },
  {
    token: "#id",
    label: "Concrete Node ID",
    explanation: "A direct reference to one specific node inside the current environment snapshot.",
    example: "#n42"
  },
  {
    token: "= true / false / unknown",
    label: "3-Valued K3 Truth",
    explanation: "Open-world truth value: true (proven), false (disproven), or unknown (missing evidence — opens a knowledge gap).",
    example: "item_available(?c:nodeId) = false"
  }
];

export const PREDICATE_DICTIONARY: Readonly<Record<string, PredicateDefinition>> = {
  phrase_concept: {
    predicate: "phrase_concept",
    category: "Observation",
    summary: "Text on an environment node matched a lexicon concept with positive or negative polarity.",
    signature: "phrase_concept(?node:nodeId, ?concept, ?polarity)",
    example: 'phrase_concept(?node:nodeId, "available", "negative")'
  },
  child_of: {
    predicate: "child_of",
    category: "Observation",
    summary: "Structural containment: the first node sits inside the second parent container node.",
    signature: "child_of(?node:nodeId, ?parent:nodeId)",
    example: "child_of(?node:nodeId, ?parent:nodeId)"
  },
  parsed_currency: {
    predicate: "parsed_currency",
    category: "Observation",
    summary: "Deterministic value grounder extracted a numeric monetary amount and currency code from a node.",
    signature: "parsed_currency(?node:nodeId, ?amount:number, ?currency:string)",
    example: "parsed_currency(?node:nodeId, ?amount:number, ?currency:string)"
  },
  parsed_rating: {
    predicate: "parsed_rating",
    category: "Observation",
    summary: "Deterministic value grounder extracted a numeric score/rating from a node.",
    signature: "parsed_rating(?node:nodeId, ?rating:number)",
    example: "parsed_rating(?node:nodeId, ?rating:number)"
  },
  parsed_percent: {
    predicate: "parsed_percent",
    category: "Observation",
    summary: "Deterministic value grounder extracted a percentage value from a node.",
    signature: "parsed_percent(?node:nodeId, ?percent:number)",
    example: "parsed_percent(?node:nodeId, ?percent:number)"
  },
  parsed_count: {
    predicate: "parsed_count",
    category: "Observation",
    summary: "Deterministic value grounder extracted a numeric count/quantity from a node.",
    signature: "parsed_count(?node:nodeId, ?count:number)",
    example: "parsed_count(?node:nodeId, ?count:number)"
  },
  node_attr: {
    predicate: "node_attr",
    category: "Observation",
    summary: "Non-secret attribute value exposed by the client on an environment node.",
    signature: "node_attr(?node:nodeId, ?attribute, ?value)",
    example: 'node_attr(?node:nodeId, "role", "button")'
  },
  offers_action: {
    predicate: "offers_action",
    category: "Observation",
    summary: "Declares that an environment node supports executing a named output action.",
    signature: "offers_action(?node:nodeId, ?action)",
    example: 'offers_action(?node:nodeId, "activate")'
  },
  view_state: {
    predicate: "view_state",
    category: "Observation",
    summary: "Reads a top-level context field from the current environment view.",
    signature: "view_state(?field, ?value)",
    example: 'view_state("screen", "catalog")'
  },
  item_available: {
    predicate: "item_available",
    category: "Derived Fact",
    summary: "Derived availability status for an item container (true if in stock, false if sold out/unavailable).",
    signature: "item_available(?container:nodeId)",
    example: "item_available(?parent:nodeId) = false"
  },
  container_price: {
    predicate: "container_price",
    category: "Derived Fact",
    summary: "Associates a parsed currency amount and unit with its enclosing item container.",
    signature: "container_price(?container:nodeId, ?amount:number, ?currency:string)",
    example: "container_price(?parent:nodeId, ?amount:number, ?currency:string)"
  },
  container_rating: {
    predicate: "container_rating",
    category: "Derived Fact",
    summary: "Associates a parsed numeric rating with its enclosing item container.",
    signature: "container_rating(?container:nodeId, ?rating:number)",
    example: "container_rating(?parent:nodeId, ?rating:number)"
  },
  control_unavailable: {
    predicate: "control_unavailable",
    category: "Derived Fact",
    summary: "Marks an interactive control node as disabled or unavailable for execution.",
    signature: "control_unavailable(?node:nodeId)",
    example: "control_unavailable(?node:nodeId)"
  },
  is_a: {
    predicate: "is_a",
    category: "Taxonomy",
    summary: "Taxonomic subtype relationship: every instance of the first concept is also the second.",
    signature: "is_a(?subtype, ?supertype)",
    example: 'is_a("mug", "drinkware")'
  },
  has_property: {
    predicate: "has_property",
    category: "Taxonomy",
    summary: "Declares a timeless semantic property associated with a concept.",
    signature: "has_property(?concept, ?property)",
    example: 'has_property("product", "price")'
  },
  negates: {
    predicate: "negates",
    category: "Linguistic",
    summary: "Lexical/semantic opposition: observing the first signal contradicts the second concept.",
    signature: "negates(?signal, ?concept)",
    example: 'negates("out_of_stock", "available")'
  },
  associated_with: {
    predicate: "associated_with",
    category: "Taxonomy",
    summary: "Semantic relatedness between two concepts across the knowledge taxonomy.",
    signature: "associated_with(?conceptA, ?conceptB)",
    example: 'associated_with("checkout", "cart")'
  },
  part_of: {
    predicate: "part_of",
    category: "Taxonomy",
    summary: "Meronymy relationship: the first concept is a component part of the second.",
    signature: "part_of(?part, ?whole)",
    example: 'part_of("handle", "mug")'
  },
  contains: {
    predicate: "contains",
    category: "Taxonomy",
    summary: "Containment relationship: the first concept normally encloses or holds the second.",
    signature: "contains(?container, ?item)",
    example: 'contains("cart", "line_item")'
  },
  indicates: {
    predicate: "indicates",
    category: "Linguistic",
    summary: "Evidential cue: observing the first signal suggests the second concept or state.",
    signature: "indicates(?signal, ?concept)",
    example: 'indicates("sold_out", "unavailable")'
  }
};

export const CORE_PREDICATE_LIST: readonly PredicateDefinition[] = Object.values(PREDICATE_DICTIONARY);

export function lookupPredicateDefinition(predicate: string): PredicateDefinition | undefined {
  return PREDICATE_DICTIONARY[predicate];
}

function readableTerm(term: FactTerm | undefined): string {
  if (term === undefined) return "unspecified";
  if (term.kind === "literal") {
    return typeof term.value === "string" ? `"${term.value}"` : String(term.value);
  }
  if (term.kind === "nodeId") return `node #${term.nodeId}`;
  return `"${term.name}"`;
}

function nodeLabel(term: FactTerm | undefined): string {
  if (term === undefined) return "a node";
  if (term.kind === "nodeId") return `Node #${term.nodeId}`;
  if (term.kind === "variable") return `Node "${term.name}"`;
  return `Node ${readableTerm(term)}`;
}

function lowerNodeLabel(term: FactTerm | undefined): string {
  if (term === undefined) return "a node";
  if (term.kind === "nodeId") return `node #${term.nodeId}`;
  if (term.kind === "variable") return `node "${term.name}"`;
  return `node ${readableTerm(term)}`;
}

function polarityHint(conceptTerm: FactTerm | undefined, polarityTerm: FactTerm | undefined): string {
  const polarity = polarityTerm?.kind === "literal" ? String(polarityTerm.value) : readableTerm(polarityTerm);
  const concept = conceptTerm?.kind === "literal" ? String(conceptTerm.value) : "";
  if (polarity === "negative" && concept === "available") {
    return 'with negative polarity (e.g. "Out of stock" / "Not available")';
  }
  if (polarity === "negative") {
    return "with negative polarity (negated phrase)";
  }
  if (polarity === "positive") {
    return "with positive polarity";
  }
  return `with polarity ${polarity}`;
}

/**
 * Translates a symbolic FactAtom into a crisp, readable plain-English sentence.
 */
export function translateAtomToEnglish(atom: FactAtom): string {
  const [a0, a1, a2] = atom.args;
  switch (atom.predicate) {
    case "phrase_concept":
      return `${nodeLabel(a0)} matches concept ${readableTerm(a1)} ${polarityHint(a1, a2)}`;
    case "child_of":
      return `${nodeLabel(a0)} is inside parent container ${readableTerm(a1)}`;
    case "parsed_currency":
      return `${nodeLabel(a0)} displays price ${readableTerm(a1)}${a2 !== undefined ? ` in currency ${readableTerm(a2)}` : ""}`;
    case "parsed_rating":
      return `${nodeLabel(a0)} displays rating ${readableTerm(a1)}`;
    case "parsed_percent":
      return `${nodeLabel(a0)} displays percentage ${readableTerm(a1)}`;
    case "parsed_count":
      return `${nodeLabel(a0)} displays count ${readableTerm(a1)}`;
    case "node_attr":
      return `${nodeLabel(a0)} has attribute ${readableTerm(a1)} equal to ${readableTerm(a2)}`;
    case "offers_action":
      return `${nodeLabel(a0)} supports action ${readableTerm(a1)}`;
    case "view_state":
      return `Environment view field ${readableTerm(a0)} is ${readableTerm(a1)}`;
    case "item_available":
      return `Item in container ${readableTerm(a0)} is available`;
    case "container_price":
      return `Container ${readableTerm(a0)} has price ${readableTerm(a1)}${a2 !== undefined ? ` (${readableTerm(a2)})` : ""}`;
    case "container_rating":
      return `Container ${readableTerm(a0)} has rating ${readableTerm(a1)}`;
    case "control_unavailable":
      return `Control ${lowerNodeLabel(a0)} is unavailable or disabled`;
    case "is_a":
      return `${readableTerm(a0)} is a subtype of ${readableTerm(a1)}`;
    case "has_property":
      return `${readableTerm(a0)} has property ${readableTerm(a1)}`;
    case "negates":
      return `${readableTerm(a0)} negates ${readableTerm(a1)}`;
    case "associated_with":
      return `${readableTerm(a0)} is semantically associated with ${readableTerm(a1)}`;
    case "part_of":
      return `${readableTerm(a0)} is a part of ${readableTerm(a1)}`;
    case "contains":
      return `${readableTerm(a0)} contains ${readableTerm(a1)}`;
    case "indicates":
      return `${readableTerm(a0)} indicates ${readableTerm(a1)}`;
    default: {
      const verb = atom.predicate.replace(/_/g, " ");
      if (atom.args.length === 0) return `Condition "${verb}" holds`;
      if (atom.args.length === 1) return `${readableTerm(a0)} satisfies "${verb}"`;
      if (atom.args.length === 2) return `${readableTerm(a0)} ${verb} ${readableTerm(a1)}`;
      return `${verb} applies to ${atom.args.map(readableTerm).join(", ")}`;
    }
  }
}

export function translateTruthAssertionToEnglish(atom: FactAtom, truth: TruthValue = "true"): string {
  const base = translateAtomToEnglish(atom);
  if (truth === "false") return `It is FALSE that: ${base}`;
  if (truth === "unknown") return `Truth is UNKNOWN (missing evidence) for: ${base}`;
  return base;
}

export function translateConditionClauseToEnglish(clause: ConditionClause): string {
  return translateTruthAssertionToEnglish(clause.atom, clause.expectedTruth);
}

export function translateActionSpecToEnglish(action: TransitionActionSpec): string {
  const targetText = action.target !== undefined ? ` on ${lowerNodeLabel(action.target)}` : "";
  const paramEntries = action.params !== undefined ? Object.entries(action.params) : [];
  const paramsText =
    paramEntries.length > 0
      ? ` with ${paramEntries.map(([k, v]) => `${k}=${readableTerm(v)}`).join(", ")}`
      : "";
  return `Perform action "${action.action}"${targetText}${paramsText}`;
}

export function translateTransitionExpectationToEnglish(expectation: TransitionExpectation): string {
  switch (expectation.kind) {
    case "fact":
      return `Expect derived fact: ${translateTruthAssertionToEnglish(expectation.atom, expectation.truth ?? "true")}`;
    case "node_added":
      return `Expect a new node${expectation.nodeVar !== undefined ? ` "${expectation.nodeVar}"` : ""} to appear${
        expectation.nodePattern !== undefined
          ? ` where ${translateAtomToEnglish(expectation.nodePattern)}`
          : ""
      }`;
    case "node_removed":
      return `Expect ${lowerNodeLabel(expectation.target)} to disappear from the view`;
    case "attr_changed":
      return `Expect attribute "${expectation.attribute}" on ${lowerNodeLabel(expectation.target)} to change${
        expectation.expectedValue !== undefined
          ? ` to ${readableTerm(expectation.expectedValue)}`
          : ""
      }`;
    case "context_changed":
      return `Expect view context field "${expectation.field}" to change${
        expectation.expectedValue !== undefined
          ? ` to ${readableTerm(expectation.expectedValue)}`
          : ""
      }`;
    case "data_returned":
      return `Expect action to return data${expectation.key !== undefined ? ` for "${expectation.key}"` : ""}${
        expectation.valueVar !== undefined ? ` bound to "${expectation.valueVar}"` : ""
      }`;
  }
}

export function translateMethodStepToEnglish(step: MethodStep): string {
  if (step.kind === "action") {
    const via = step.ruleId !== undefined ? ` (via rule ${step.ruleId})` : "";
    return `${translateActionSpecToEnglish(step.action)}${via}`;
  }
  return `Achieve subgoal: ${translateAtomToEnglish(step.goal)}`;
}
