import {
  conceptLexiconEntrySchema,
  knowledgeFactSchema
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  KnowledgeFact,
  KnowledgeLayer,
  Polarity
} from "../../../packages/contracts/src/connections.ts";
import {
  fetchSchemaOrgJsonLd,
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon,
  isDomainNeutralText,
  splitIdentifierWords,
  toSnakeConcept,
  type FetchSchemaOrgOptions,
  type SchemaOrgGraphDocument,
  type SchemaOrgLabelValue
} from "../dataset-assembly/index.ts";

export const SCHEMA_ORG_FULL_SOURCE = "schema.org-full-jsonld" as const;
export const SCHEMA_ORG_FULL_LICENSE = "Apache-2.0" as const;

/** Schema.org roots excluded as domain-specific medical/bio/sports trivia. */
const EXCLUDED_SUBTREE_ROOTS: ReadonlySet<string> = new Set([
  "AnatomicalStructure", "BioChemEntity", "ChemicalSubstance", "DrugCostCategory",
  "DrugPregnancyCategory", "DrugPrescriptionStatus", "ExerciseAction", "Gene",
  "HealthAndBeautyBusiness", "HealthAspectEnumeration", "HealthInsurancePlan",
  "HealthPlanCostSharingSpecification", "HealthPlanFormulary", "HealthPlanNetwork",
  "InfectiousAgentClass", "MedicalAudience", "MedicalBusiness", "MedicalEntity",
  "MedicalEnumeration", "MedicalOrganization", "MedicalSpecialty", "MedicineSystem",
  "MolecularEntity", "Patient", "PhysicalActivityCategory", "Protein",
  "SportsActivityLocation", "SportsEvent", "SportsOrganization", "SportsTeam", "Taxon"
]);

const EXCLUDED_CLASS_PREFIXES: readonly string[] = [
  "Medical", "Drug", "HealthPlan", "Anatomical", "Sports", "Surgical",
  "Pathology", "Veterinary", "Dentist", "Hospital", "Pharmacy", "Physician"
];

const NEGATIVE_STATUS_ENUMS: Readonly<Record<string, string>> = {
  OutOfStock: "available", SoldOut: "available", Discontinued: "available", BackOrder: "available",
  FailedActionStatus: "completed_action_status", OrderCancelled: "order_delivered",
  OrderProblem: "order_delivered", OrderReturned: "order_delivered",
  PaymentDeclined: "payment_complete", PaymentPastDue: "payment_complete",
  ReservationCancelled: "reservation_confirmed", EventCancelled: "event_scheduled",
  EventPostponed: "event_scheduled", DamagedCondition: "new_condition",
  MerchantReturnNotPermitted: "merchant_return_finite_return_window"
};

const POSITIVE_STATUS_ENUMS: ReadonlySet<string> = new Set([
  "InStock", "CompletedActionStatus", "OrderDelivered", "OrderPickupAvailable",
  "PaymentComplete", "ReservationConfirmed", "EventScheduled", "NewCondition", "FullRefund"
]);

const NEGATIVE_ACTION_PAIRS: readonly (readonly [string, string])[] = [
  ["CancelAction", "ConfirmAction"], ["DeactivateAction", "ActivateAction"],
  ["DeleteAction", "CreateAction"], ["DisagreeAction", "AgreeAction"],
  ["IgnoreAction", "AcceptAction"], ["RejectAction", "AcceptAction"],
  ["RemoveAction", "AddAction"], ["SuspendAction", "ResumeAction"],
  ["UnRegisterAction", "RegisterAction"]
];

const POSITIVE_ACTION_SET: ReadonlySet<string> = new Set([
  "AcceptAction", "ActivateAction", "AddAction", "AgreeAction", "ApproveAction",
  "AuthenticateAction", "AuthorizeAction", "BuyAction", "ConfirmAction", "CreateAction",
  "EndorseAction", "OrderAction", "PayAction", "RegisterAction", "ReserveAction",
  "ResumeAction", "SubscribeAction"
]);

const NEGATIVE_ACTION_SET: ReadonlySet<string> = new Set(
  NEGATIVE_ACTION_PAIRS.map(([neg]) => neg)
);

export type ParseSchemaOrgFullOptions = {
  readonly layer?: KnowledgeLayer;
  readonly validateSchemas?: boolean;
};

export type SchemaOrgFullStats = {
  readonly totalGraphNodes: number;
  readonly keptClasses: number;
  readonly excludedNoiseClasses: number;
  readonly taxonomyFacts: number;
  readonly propertyFacts: number;
  readonly enumFacts: number;
  readonly negationFacts: number;
  readonly lexiconEntries: number;
  readonly filteredOutFacts: number;
  readonly filteredOutLexiconEntries: number;
};

export type SchemaOrgFullResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: SchemaOrgFullStats;
};

function stripPrefix(id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  if (id.startsWith("schema:")) return id.slice("schema:".length);
  const slashIndex = id.lastIndexOf("/");
  if (slashIndex >= 0 && slashIndex + 1 < id.length) {
    return id.slice(slashIndex + 1);
  }
  return undefined;
}

function toArray<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

function extractLabel(label: SchemaOrgLabelValue | undefined, fallback: string): string {
  if (typeof label === "string" && label.trim().length > 0) return label.trim();
  if (typeof label === "object" && label !== null && typeof label["@value"] === "string") {
    const trimmed = label["@value"].trim();
    if (trimmed.length > 0) return trimmed;
  }
  return fallback;
}

function toSpacePhrase(name: string): string {
  return splitIdentifierWords(name).join(" ");
}

function hasExcludedPrefix(name: string): boolean {
  return EXCLUDED_CLASS_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function buildFact(
  id: string,
  predicate: string,
  subject: string,
  object: string,
  layer: KnowledgeLayer,
  validate: boolean
): KnowledgeFact {
  const fact: KnowledgeFact = {
    id,
    predicate,
    args: [{ kind: "literal", value: subject }, { kind: "literal", value: object }],
    layer,
    evidenceGrade: "promoted",
    source: SCHEMA_ORG_FULL_SOURCE,
    license: SCHEMA_ORG_FULL_LICENSE
  };
  return validate ? knowledgeFactSchema.parse(fact) : fact;
}

/**
 * Extracts the full domain-neutral Schema.org class hierarchy, property domain links,
 * status enumerations, negations, and action/enumeration lexicon entries while filtering
 * out medical/biological/sports trivia and non-neutral terms.
 */
export function parseSchemaOrgFull(
  document: SchemaOrgGraphDocument,
  options: ParseSchemaOrgFullOptions = {}
): SchemaOrgFullResult {
  const layer = options.layer ?? "l1_global";
  const validate = options.validateSchemas === true;
  const graph = document["@graph"] ?? [];

  type ParsedClass = { readonly name: string; readonly label: string; readonly parents: readonly string[] };
  type ParsedProp = { readonly name: string; readonly domains: readonly string[] };
  type ParsedEnum = { readonly name: string; readonly label: string; readonly enumType: string };

  const classes = new Map<string, ParsedClass>();
  const properties: ParsedProp[] = [];
  const enumMembers: ParsedEnum[] = [];

  for (const node of graph) {
    const name = stripPrefix(node["@id"]);
    if (name === undefined || name.length === 0) continue;
    const types = toArray(node["@type"]);
    const label = extractLabel(node["rdfs:label"], name);

    if (types.includes("rdfs:Class")) {
      const parents: string[] = [];
      for (const ref of toArray(node["rdfs:subClassOf"])) {
        const parentName = stripPrefix(ref["@id"]);
        if (parentName !== undefined) parents.push(parentName);
      }
      classes.set(name, { name, label, parents });
      continue;
    }

    if (types.includes("rdf:Property")) {
      const domains: string[] = [];
      for (const ref of toArray(node["schema:domainIncludes"])) {
        const domainName = stripPrefix(ref["@id"]);
        if (domainName !== undefined) domains.push(domainName);
      }
      properties.push({ name, domains });
      continue;
    }

    for (const rawType of types) {
      const typeName = stripPrefix(rawType);
      if (typeName !== undefined) {
        enumMembers.push({ name, label, enumType: typeName });
      }
    }
  }

  const isDescendantOf = (className: string, roots: ReadonlySet<string>): boolean => {
    const visited = new Set<string>();
    const stack: string[] = [className];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || visited.has(current)) continue;
      visited.add(current);
      if (roots.has(current)) return true;
      const info = classes.get(current);
      if (info === undefined) continue;
      for (const parent of info.parents) {
        if (!visited.has(parent)) stack.push(parent);
      }
    }
    return false;
  };

  const keptClasses = new Set<string>();
  let excludedNoiseClasses = 0;
  for (const className of classes.keys()) {
    if (
      !isDomainNeutralText(className) ||
      hasExcludedPrefix(className) ||
      isDescendantOf(className, EXCLUDED_SUBTREE_ROOTS)
    ) {
      excludedNoiseClasses += 1;
      continue;
    }
    keptClasses.add(className);
  }

  const actionRoot = new Set<string>(["Action"]);
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactKeys = new Set<string>();
  const seenLexIds = new Set<string>();

  const pushFact = (id: string, predicate: string, subject: string, object: string): boolean => {
    if (subject.length === 0 || object.length === 0 || subject === object) return false;
    const key = `${predicate}:${subject}:${object}`;
    if (seenFactKeys.has(key)) return false;
    seenFactKeys.add(key);
    rawFacts.push(buildFact(id, predicate, subject, object, layer, validate));
    return true;
  };

  let taxonomyFacts = 0;
  const sortedClasses = [...keptClasses].sort();
  for (const className of sortedClasses) {
    const info = classes.get(className);
    if (info === undefined) continue;
    const childSnake = toSnakeConcept(className);
    for (const parentName of [...info.parents].sort()) {
      if (!keptClasses.has(parentName)) continue;
      const parentSnake = toSnakeConcept(parentName);
      if (pushFact(`l1.schema_full.is_a.${childSnake}.${parentSnake}`, "is_a", childSnake, parentSnake)) {
        taxonomyFacts += 1;
      }
    }
  }

  let propertyFacts = 0;
  for (const prop of [...properties].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    if (!isDomainNeutralText(prop.name) || hasExcludedPrefix(prop.name)) continue;
    const propSnake = toSnakeConcept(prop.name);
    if (propSnake.length === 0 || !isDomainNeutralText(propSnake)) continue;
    for (const domainName of [...prop.domains].sort()) {
      if (!keptClasses.has(domainName)) continue;
      const domainSnake = toSnakeConcept(domainName);
      if (pushFact(`l1.schema_full.has_property.${domainSnake}.${propSnake}`, "has_property", domainSnake, propSnake)) {
        propertyFacts += 1;
      }
    }
  }

  let enumFacts = 0;
  let negationFacts = 0;
  for (const member of [...enumMembers].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    if (!keptClasses.has(member.enumType)) continue;
    if (!isDomainNeutralText(member.name) || hasExcludedPrefix(member.name)) continue;
    const memberSnake = toSnakeConcept(member.name);
    const enumSnake = toSnakeConcept(member.enumType);

    if (pushFact(`l1.schema_full.is_a.${memberSnake}.${enumSnake}`, "is_a", memberSnake, enumSnake)) enumFacts += 1;

    const negTarget = NEGATIVE_STATUS_ENUMS[member.name];
    if (negTarget !== undefined && pushFact(`l1.schema_full.negates.${memberSnake}.${negTarget}`, "negates", memberSnake, negTarget)) {
      negationFacts += 1;
    }

    const lexId = `l1.schema_full.lex.enum.${memberSnake}`;
    const phrase = toSpacePhrase(member.label);
    if (!seenLexIds.has(lexId) && phrase.length > 0 && isDomainNeutralText(phrase)) {
      seenLexIds.add(lexId);
      const polarity: Polarity =
        negTarget !== undefined ? "negative" : POSITIVE_STATUS_ENUMS.has(member.name) ? "positive" : "neutral";
      const entry: ConceptLexiconEntry = {
        id: lexId,
        concept: memberSnake,
        surfaceForms: [phrase],
        polarity,
        partOfSpeech: "phrase",
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 0.9,
        ...(negTarget !== undefined ? { negatesConcepts: [negTarget] } : {}),
        source: SCHEMA_ORG_FULL_SOURCE,
        license: SCHEMA_ORG_FULL_LICENSE
      };
      rawLexicon.push(validate ? conceptLexiconEntrySchema.parse(entry) : entry);
    }
  }

  // Action polarity negations & lexicon entries
  for (const [negClass, posClass] of NEGATIVE_ACTION_PAIRS) {
    if (!keptClasses.has(negClass) || !keptClasses.has(posClass)) continue;
    const negSnake = toSnakeConcept(negClass);
    const posSnake = toSnakeConcept(posClass);
    if (pushFact(`l1.schema_full.negates.${negSnake}.${posSnake}`, "negates", negSnake, posSnake)) {
      negationFacts += 1;
    }
  }

  for (const className of sortedClasses) {
    if (!isDescendantOf(className, actionRoot) || className === "Action") continue;
    const actionSnake = toSnakeConcept(className);
    const stripped = className.endsWith("Action") ? className.slice(0, -"Action".length) : className;
    const phrase = toSpacePhrase(stripped);
    const lexId = `l1.schema_full.lex.action.${actionSnake}`;
    if (phrase.length === 0 || seenLexIds.has(lexId) || !isDomainNeutralText(phrase)) continue;
    seenLexIds.add(lexId);

    const polarity: Polarity = NEGATIVE_ACTION_SET.has(className)
      ? "negative"
      : POSITIVE_ACTION_SET.has(className)
        ? "positive"
        : "neutral";

    const entry: ConceptLexiconEntry = {
      id: lexId,
      concept: actionSnake,
      surfaceForms: [phrase],
      polarity,
      partOfSpeech: "verb",
      layer,
      evidenceGrade: "linguistic_hypothesis",
      matchWeight: 0.9,
      source: SCHEMA_ORG_FULL_SOURCE,
      license: SCHEMA_ORG_FULL_LICENSE
    };
    rawLexicon.push(validate ? conceptLexiconEntrySchema.parse(entry) : entry);
  }

  const cleanFacts = filterDomainNeutralFacts(rawFacts);
  const cleanLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: cleanFacts.kept,
    lexicon: cleanLexicon.kept,
    stats: {
      totalGraphNodes: graph.length,
      keptClasses: keptClasses.size,
      excludedNoiseClasses,
      taxonomyFacts,
      propertyFacts,
      enumFacts,
      negationFacts,
      lexiconEntries: cleanLexicon.kept.length,
      filteredOutFacts: cleanFacts.droppedCount,
      filteredOutLexiconEntries: cleanLexicon.droppedEntries
    }
  };
}

/** Convenience loader that fetches (or reads cached) Schema.org JSON-LD and runs `parseSchemaOrgFull`. */
export async function loadFullSchemaOrg(
  options: FetchSchemaOrgOptions & ParseSchemaOrgFullOptions = {}
): Promise<SchemaOrgFullResult> {
  const document = await fetchSchemaOrgJsonLd(options);
  return parseSchemaOrgFull(document, options);
}
