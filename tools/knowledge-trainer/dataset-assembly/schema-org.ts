import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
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
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon,
  isDomainNeutralText,
  splitIdentifierWords
} from "./domain-filter.ts";

/** Official Schema.org JSON-LD ontology release URL (Apache 2.0). */
export const SCHEMA_ORG_JSONLD_URL =
  "https://schema.org/version/latest/schemaorg-current-https.jsonld" as const;

export const SCHEMA_ORG_SOURCE = "schema.org-jsonld" as const;
export const SCHEMA_ORG_LICENSE = "Apache-2.0" as const;

export type SchemaOrgIdRef = {
  readonly "@id"?: string;
};

export type SchemaOrgLabelValue = string | { readonly "@value"?: string };

export type SchemaOrgGraphNode = {
  readonly "@id"?: string;
  readonly "@type"?: string | readonly string[];
  readonly "rdfs:label"?: SchemaOrgLabelValue;
  readonly "rdfs:comment"?: SchemaOrgLabelValue;
  readonly "rdfs:subClassOf"?: SchemaOrgIdRef | readonly SchemaOrgIdRef[];
  readonly "schema:domainIncludes"?: SchemaOrgIdRef | readonly SchemaOrgIdRef[];
  readonly "schema:rangeIncludes"?: SchemaOrgIdRef | readonly SchemaOrgIdRef[];
};

export type SchemaOrgGraphDocument = {
  readonly "@graph"?: readonly SchemaOrgGraphNode[];
};

export type FetchSchemaOrgOptions = {
  readonly url?: string;
  readonly cacheDir?: string;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
};

export type ParseSchemaOrgOptions = {
  readonly layer?: KnowledgeLayer;
};

export type SchemaOrgExtractionResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: {
    readonly totalGraphNodes: number;
    readonly selectedClasses: number;
    readonly taxonomyFacts: number;
    readonly propertyFacts: number;
    readonly enumFacts: number;
    readonly negationFacts: number;
    readonly lexiconEntries: number;
    readonly filteredOutFacts: number;
    readonly filteredOutLexiconEntries: number;
    readonly filteredOutLexiconPhrases: number;
  };
};

import {
  CURATED_ACTION_LEXICON_CLASSES,
  DIRECT_SUBCLASS_EXPANSION_ROOTS,
  ENUM_SEMANTICS,
  SCHEMA_ORG_ACTION_ROOTS,
  SCHEMA_ORG_ENTITY_ROOTS,
  SCHEMA_ORG_EXPLICIT_CLASSES,
  TARGET_ENUMERATION_TYPES,
  TARGET_SCHEMA_PROPERTIES
} from "./schema-org-catalog.ts";

export { SCHEMA_ORG_ACTION_ROOTS, SCHEMA_ORG_ENTITY_ROOTS } from "./schema-org-catalog.ts";

const NEGATIVE_ACTION_CLASSES: ReadonlySet<string> = new Set([
  "CancelAction",
  "DeactivateAction",
  "DeleteAction",
  "DisagreeAction",
  "IgnoreAction",
  "RejectAction",
  "RemoveAction",
  "SuspendAction",
  "UnRegisterAction"
]);

const POSITIVE_ACTION_CLASSES: ReadonlySet<string> = new Set([
  "AcceptAction",
  "ActivateAction",
  "AddAction",
  "AgreeAction",
  "ApproveAction",
  "AuthenticateAction",
  "AuthorizeAction",
  "BuyAction",
  "ConfirmAction",
  "CreateAction",
  "EndorseAction",
  "OrderAction",
  "PayAction",
  "RegisterAction",
  "ReserveAction",
  "ResumeAction",
  "SubscribeAction"
]);

function stripSchemaPrefix(id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  if (id.startsWith("schema:")) return id.slice("schema:".length);
  if (id.startsWith("https://schema.org/")) return id.slice("https://schema.org/".length);
  if (id.startsWith("http://schema.org/")) return id.slice("http://schema.org/".length);
  return undefined;
}

function toArray<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

function extractLabelText(label: SchemaOrgLabelValue | undefined, fallback: string): string {
  if (typeof label === "string" && label.trim().length > 0) return label.trim();
  if (typeof label === "object" && label !== null && typeof label["@value"] === "string") {
    const trimmed = label["@value"].trim();
    if (trimmed.length > 0) return trimmed;
  }
  return fallback;
}

/** Converts PascalCase/camelCase Schema.org names into canonical snake_case concepts. */
export function toSnakeConcept(name: string): string {
  return splitIdentifierWords(name).join("_");
}

function toSpacePhrase(name: string): string {
  return splitIdentifierWords(name).join(" ");
}

function makeRelationFact(
  id: string,
  predicate: string,
  subject: string,
  object: string,
  layer: KnowledgeLayer
): KnowledgeFact {
  return knowledgeFactSchema.parse({
    id,
    predicate,
    args: [
      { kind: "literal", value: subject },
      { kind: "literal", value: object }
    ],
    layer,
    evidenceGrade: "promoted",
    source: SCHEMA_ORG_SOURCE,
    license: SCHEMA_ORG_LICENSE
  });
}

/**
 * Fetches the official Schema.org JSON-LD ontology (Apache 2.0), using an optional
 * local cache directory to support fast deterministic re-runs.
 */
export async function fetchSchemaOrgJsonLd(
  options: FetchSchemaOrgOptions = {}
): Promise<SchemaOrgGraphDocument> {
  const url = options.url ?? SCHEMA_ORG_JSONLD_URL;
  const cacheDir = options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(cacheDir, "schemaorg-current-https.jsonld");

  if (options.forceRefresh !== true) {
    try {
      const cached = await readFile(cachePath, "utf8");
      return JSON.parse(cached) as SchemaOrgGraphDocument;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw error;
    }
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`schema_org.fetch_failed:${String(response.status)}:${url}`);
  }
  const text = await response.text();
  const parsed = JSON.parse(text) as SchemaOrgGraphDocument;

  await mkdir(cacheDir, { recursive: true });
  await writeFile(cachePath, text, "utf8");

  return parsed;
}

/**
 * Deterministically parses an official Schema.org JSON-LD `@graph` into domain-neutral
 * `is_a`, `has_property`, and `negates` `KnowledgeFact`s plus Action/Enumeration `ConceptLexiconEntry` items.
 */
export function parseSchemaOrgOntology(
  document: SchemaOrgGraphDocument,
  options: ParseSchemaOrgOptions = {}
): SchemaOrgExtractionResult {
  const layer = options.layer ?? "l1_global";
  const graph = document["@graph"] ?? [];

  type ParsedClass = {
    readonly name: string;
    readonly label: string;
    readonly parents: readonly string[];
  };
  type ParsedProperty = {
    readonly name: string;
    readonly domains: readonly string[];
  };
  type ParsedEnumMember = {
    readonly name: string;
    readonly label: string;
    readonly enumType: string;
  };

  const classes = new Map<string, ParsedClass>();
  const properties: ParsedProperty[] = [];
  const enumMembers: ParsedEnumMember[] = [];

  for (const node of graph) {
    const name = stripSchemaPrefix(node["@id"]);
    if (name === undefined || name.length === 0) continue;
    const types = toArray(node["@type"]);
    const label = extractLabelText(node["rdfs:label"], name);

    if (types.includes("rdfs:Class")) {
      const parents: string[] = [];
      for (const ref of toArray(node["rdfs:subClassOf"])) {
        const parentName = stripSchemaPrefix(ref["@id"]);
        if (parentName !== undefined) parents.push(parentName);
      }
      classes.set(name, { name, label, parents });
      continue;
    }

    if (types.includes("rdf:Property")) {
      if (!TARGET_SCHEMA_PROPERTIES.has(name)) continue;
      const domains: string[] = [];
      for (const ref of toArray(node["schema:domainIncludes"])) {
        const domainName = stripSchemaPrefix(ref["@id"]);
        if (domainName !== undefined) domains.push(domainName);
      }
      properties.push({ name, domains });
      continue;
    }

    for (const rawType of types) {
      const typeName = stripSchemaPrefix(rawType);
      if (typeName !== undefined && TARGET_ENUMERATION_TYPES.has(typeName)) {
        enumMembers.push({ name, label, enumType: typeName });
      }
    }
  }

  const actionRootSet = new Set<string>(SCHEMA_ORG_ACTION_ROOTS);
  const coreRootSet = new Set<string>([
    ...SCHEMA_ORG_ACTION_ROOTS,
    ...SCHEMA_ORG_ENTITY_ROOTS,
    ...SCHEMA_ORG_EXPLICIT_CLASSES
  ]);

  const isDescendantOf = (className: string, ancestorSet: ReadonlySet<string>): boolean => {
    const visited = new Set<string>();
    const stack: string[] = [className];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined || visited.has(current)) continue;
      visited.add(current);
      if (ancestorSet.has(current)) return true;
      const info = classes.get(current);
      if (info === undefined) continue;
      for (const parent of info.parents) {
        if (!visited.has(parent)) stack.push(parent);
      }
    }
    return false;
  };

  // Select core roots + all neutral Action descendants + direct subclasses of commerce/value roots.
  const selectedClasses = new Set<string>();
  for (const [name, info] of classes.entries()) {
    if (!isDomainNeutralText(name)) continue;
    if (coreRootSet.has(name)) {
      selectedClasses.add(name);
      continue;
    }
    if (isDescendantOf(name, actionRootSet)) {
      selectedClasses.add(name);
      continue;
    }
    if (info.parents.some((parent) => DIRECT_SUBCLASS_EXPANSION_ROOTS.has(parent))) {
      selectedClasses.add(name);
    }
  }

  // Ensure every parent along selected chains is also included if domain-neutral.
  const pendingParents = [...selectedClasses];
  while (pendingParents.length > 0) {
    const current = pendingParents.pop();
    if (current === undefined) continue;
    const info = classes.get(current);
    if (info === undefined) continue;
    for (const parent of info.parents) {
      if (!selectedClasses.has(parent) && classes.has(parent) && isDomainNeutralText(parent)) {
        selectedClasses.add(parent);
        pendingParents.push(parent);
      }
    }
  }

  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactKeys = new Set<string>();

  const pushFact = (
    id: string,
    predicate: string,
    subject: string,
    object: string
  ): boolean => {
    if (subject.length === 0 || object.length === 0 || subject === object) return false;
    const key = `${predicate}:${subject}:${object}`;
    if (seenFactKeys.has(key)) return false;
    seenFactKeys.add(key);
    rawFacts.push(makeRelationFact(id, predicate, subject, object, layer));
    return true;
  };

  // 1. Class rdfs:subClassOf -> is_a facts
  let taxonomyFacts = 0;
  const sortedClassNames = [...selectedClasses].sort();
  for (const className of sortedClassNames) {
    const info = classes.get(className);
    if (info === undefined) continue;
    const childSnake = toSnakeConcept(className);
    const sortedParents = [...info.parents].sort();
    for (const parentName of sortedParents) {
      if (!selectedClasses.has(parentName)) continue;
      const parentSnake = toSnakeConcept(parentName);
      if (
        pushFact(
          `l1.schema.is_a.${childSnake}.${parentSnake}`,
          "is_a",
          childSnake,
          parentSnake
        )
      ) {
        taxonomyFacts += 1;
      }
    }
  }

  // 2. Key rdf:Property domainIncludes -> has_property facts
  let propertyFacts = 0;
  const sortedProperties = [...properties].sort((a, b) => a.name.localeCompare(b.name));
  for (const prop of sortedProperties) {
    const propSnake = toSnakeConcept(prop.name);
    if (!isDomainNeutralText(propSnake)) continue;
    const sortedDomains = [...prop.domains].sort();
    for (const domainName of sortedDomains) {
      if (!selectedClasses.has(domainName)) continue;
      const domainSnake = toSnakeConcept(domainName);
      if (
        pushFact(
          `l1.schema.has_property.${domainSnake}.${propSnake}`,
          "has_property",
          domainSnake,
          propSnake
        )
      ) {
        propertyFacts += 1;
      }
    }
  }

  // 3. Enumeration members -> is_a + negates + lexicon entries
  let enumFacts = 0;
  let negationFacts = 0;
  const sortedEnums = [...enumMembers].sort((a, b) => a.name.localeCompare(b.name));
  for (const member of sortedEnums) {
    if (!isDomainNeutralText(member.name)) continue;
    const memberSnake = toSnakeConcept(member.name);
    const enumSnake = toSnakeConcept(member.enumType);

    if (
      pushFact(
        `l1.schema.is_a.${memberSnake}.${enumSnake}`,
        "is_a",
        memberSnake,
        enumSnake
      )
    ) {
      enumFacts += 1;
    }

    const semantics = ENUM_SEMANTICS[member.name];
    if (semantics?.negatesFactTarget !== undefined) {
      if (
        pushFact(
          `l1.schema.negates.${memberSnake}.${semantics.negatesFactTarget}`,
          "negates",
          memberSnake,
          semantics.negatesFactTarget
        )
      ) {
        negationFacts += 1;
      }
    }

    const basePhrase = toSpacePhrase(member.label);
    const surfaceForms = [...new Set([basePhrase, ...(semantics?.extraSurfaceForms ?? [])])];
    const polarity: Polarity = semantics?.polarity ?? "neutral";

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.schema.lex.${memberSnake}`,
        concept: memberSnake,
        surfaceForms,
        polarity,
        partOfSpeech: member.enumType === "ItemAvailability" ? "adjective" : "phrase",
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 0.95,
        ...(semantics?.negatesConcepts !== undefined && semantics.negatesConcepts.length > 0
          ? { negatesConcepts: [...semantics.negatesConcepts] }
          : {}),
        source: SCHEMA_ORG_SOURCE,
        license: SCHEMA_ORG_LICENSE
      })
    );
  }

  // 4. Curated Action subclasses -> lexicon entries
  for (const className of sortedClassNames) {
    if (!CURATED_ACTION_LEXICON_CLASSES.has(className)) continue;
    const actionSnake = toSnakeConcept(className);
    const strippedVerb = className.endsWith("Action")
      ? className.slice(0, -"Action".length)
      : className;
    const verbPhrase = toSpacePhrase(strippedVerb);
    if (verbPhrase.length === 0) continue;

    const polarity: Polarity = NEGATIVE_ACTION_CLASSES.has(className)
      ? "negative"
      : POSITIVE_ACTION_CLASSES.has(className)
        ? "positive"
        : "neutral";

    const surfaceForms = [verbPhrase];
    if (strippedVerb === "UnRegister") {
      surfaceForms.push("unregister");
    }

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.schema.lex.${actionSnake}`,
        concept: actionSnake,
        surfaceForms,
        polarity,
        partOfSpeech: "verb",
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: 0.9,
        source: SCHEMA_ORG_SOURCE,
        license: SCHEMA_ORG_LICENSE
      })
    );
  }

  const filteredFacts = filterDomainNeutralFacts(rawFacts);
  const filteredLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: filteredFacts.kept,
    lexicon: filteredLexicon.kept,
    stats: {
      totalGraphNodes: graph.length,
      selectedClasses: selectedClasses.size,
      taxonomyFacts,
      propertyFacts,
      enumFacts,
      negationFacts,
      lexiconEntries: filteredLexicon.kept.length,
      filteredOutFacts: filteredFacts.droppedCount,
      filteredOutLexiconEntries: filteredLexicon.droppedEntries,
      filteredOutLexiconPhrases: filteredLexicon.droppedPhrases
    }
  };
}
