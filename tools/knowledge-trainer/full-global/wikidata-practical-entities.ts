import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { conceptLexiconEntrySchema, knowledgeFactSchema } from "../../../packages/contracts/src/connections.ts";
import type { ConceptLexiconEntry, KnowledgeFact, KnowledgeLayer } from "../../../packages/contracts/src/connections.ts";
import { filterDomainNeutralFacts, filterDomainNeutralLexicon, splitIdentifierWords } from "../dataset-assembly/index.ts";

export const WIKIDATA_PRACTICAL_SOURCE = "wikidata-practical-entities" as const;
export const WIKIDATA_STRUCTURED_DATA_LICENSE = "CC0-1.0" as const;
export const WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql" as const;
export const WIKIDATA_SELECTION_POLICY_VERSION = "sitelinks-ranked-v1" as const;

export const WIKIDATA_STEM_MIN_SITELINKS = 25 as const;
export const WIKIDATA_STEM_TOTAL_LIMIT = 1_500 as const;

export type WikidataFamily = {
  readonly id: string;
  readonly rootQid: string;
  readonly label: string;
  readonly limit: number;
  readonly minSitelinks?: number;
};
export type WikidataPracticalEntity = {
  readonly qid: string;
  readonly label: string;
  readonly family: string;
  readonly alpha2?: string;
  readonly alpha3?: string;
  readonly numeric?: string;
  readonly regionCode?: string;
  readonly currencyCode?: string;
  readonly fileExtension?: string;
};
export type WikidataExtractionResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: { readonly requestedLimit: number; readonly entities: number; readonly filteredEntities: number; readonly countryCodes: number; readonly regionCodes: number; readonly currencyCodes: number; readonly fileFormats: number };
};
export type FetchWikidataOptions = {
  readonly endpoint?: string;
  readonly cacheDir?: string;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly families?: readonly WikidataFamily[];
  readonly totalLimit?: number;
};

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

/**
 * Strictly capped (`sitelinks >= 25`, total `<= 1,500`, `CC0-1.0`) practical STEM Wikidata families
 * to prevent encyclopedia/trivia bloat while preserving high-signal canonical STEM entities.
 */
export const WIKIDATA_PRACTICAL_STEM_FAMILIES: readonly WikidataFamily[] = [
  { id: "programming_language", rootQid: "Q9143", label: "programming_language", limit: 350, minSitelinks: WIKIDATA_STEM_MIN_SITELINKS },
  { id: "physical_quantity", rootQid: "Q107715", label: "physical_quantity", limit: 350, minSitelinks: WIKIDATA_STEM_MIN_SITELINKS },
  { id: "chemical_compound_common", rootQid: "Q11173", label: "chemical_compound", limit: 400, minSitelinks: WIKIDATA_STEM_MIN_SITELINKS },
  { id: "mathematical_concept", rootQid: "Q151885", label: "mathematical_concept", limit: 400, minSitelinks: WIKIDATA_STEM_MIN_SITELINKS }
];

const WIKIDATA_STEM_FAMILY_IDS: ReadonlySet<string> = new Set(
  WIKIDATA_PRACTICAL_STEM_FAMILIES.map((family) => family.id)
);

export const WIKIDATA_PRACTICAL_FAMILIES: readonly WikidataFamily[] = [
  { id: "software", rootQid: "Q7397", label: "software", limit: 9_000 },
  { id: "file_format", rootQid: "Q235557", label: "file_format", limit: 5_000 },
  { id: "measurement_unit", rootQid: "Q47574", label: "measurement_unit", limit: 5_000 },
  { id: "everyday_object", rootQid: "Q488383", label: "physical_object", limit: 17_000 },
  { id: "symbol", rootQid: "Q80071", label: "symbol", limit: 4_000 },
  { id: "country", rootQid: "Q6256", label: "country", limit: 500 },
  { id: "region", rootQid: "Q56061", label: "geographic_region", limit: 4_000 },
  { id: "currency", rootQid: "Q8142", label: "currency", limit: 500 },
  ...WIKIDATA_PRACTICAL_STEM_FAMILIES
];

type Binding = { readonly value?: unknown };
type WikidataSparqlResponse = { readonly results?: { readonly bindings?: readonly Readonly<Record<string, Binding>>[] } };

function canonicalConcept(label: string): string {
  return splitIdentifierWords(label).join("_");
}

function readBinding(row: Readonly<Record<string, Binding>>, name: string): string | undefined {
  const value = row[name]?.value;
  return typeof value === "string" ? value : undefined;
}

/** Parses rows returned by the public SPARQL endpoint into the curated subset shape. */
export function parseWikidataBindings(rows: readonly Readonly<Record<string, Binding>>[], family: WikidataFamily): readonly WikidataPracticalEntity[] {
  const entities: WikidataPracticalEntity[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const item = readBinding(row, "item");
    const label = readBinding(row, "itemLabel")?.trim();
    if (item === undefined || label === undefined || label.length === 0) continue;
    const qid = item.slice(item.lastIndexOf("/") + 1);
    if (!/^Q[1-9][0-9]*$/u.test(qid) || label === qid || seen.has(qid)) continue;
    seen.add(qid);
    const alpha2 = readBinding(row, "alpha2")?.toUpperCase();
    const alpha3 = readBinding(row, "alpha3")?.toUpperCase();
    const numeric = readBinding(row, "numeric");
    const regionCode = readBinding(row, "regionCode")?.toUpperCase();
    const currencyCode = readBinding(row, "currencyCode")?.toUpperCase();
    const rawExtension = readBinding(row, "extension")?.trim().replace(/^\./u, "").toLowerCase();
    entities.push({
      qid,
      label,
      family: family.id,
      ...(alpha2 !== undefined && /^[A-Z]{2}$/u.test(alpha2) ? { alpha2 } : {}),
      ...(alpha3 !== undefined && /^[A-Z]{3}$/u.test(alpha3) ? { alpha3 } : {}),
      ...(numeric !== undefined && /^[0-9]{3}$/u.test(numeric) ? { numeric } : {}),
      ...(regionCode !== undefined && /^[A-Z]{2}-[A-Z0-9]{1,3}$/u.test(regionCode) ? { regionCode } : {}),
      ...(currencyCode !== undefined && /^[A-Z]{3}$/u.test(currencyCode) ? { currencyCode } : {}),
      ...(rawExtension !== undefined && /^[a-z0-9]{1,10}$/u.test(rawExtension) ? { fileExtension: rawExtension } : {})
    });
  }
  return entities;
}

export function buildWikidataQuery(family: WikidataFamily): string {
  const codePatterns: Readonly<Record<string, readonly string[]>> = {
    country: [
      "  ?item wdt:P297 ?alpha2.",
      "  OPTIONAL { ?item wdt:P298 ?alpha3. }",
      "  OPTIONAL { ?item wdt:P299 ?numeric. }"
    ],
    region: ["  ?item wdt:P300 ?regionCode."],
    currency: ["  ?item wdt:P498 ?currencyCode."],
    file_format: ["  ?item wdt:P1195 ?extension."]
  };
  const classPattern = [
    `  { ?item wdt:P31 wd:${family.rootQid}. }`,
    `  UNION { ?item wdt:P31/wdt:P279 wd:${family.rootQid}. }`
  ];
  const selectedPattern = codePatterns[family.id] ?? classPattern;
  const familyFields: Readonly<Record<string, readonly string[]>> = {
    country: ["alpha2", "alpha3", "numeric"],
    region: ["regionCode"],
    currency: ["currencyCode"],
    file_format: ["extension"]
  };
  const orderedFields = familyFields[family.id] ?? [];
  const orderBy = ["?item", ...orderedFields.map((field) => `?${field}`)].join(" ");
  const sitelinkFilter =
    family.minSitelinks !== undefined ? [`  FILTER(?sitelinks >= ${String(family.minSitelinks)})`] : [];
  return [
    "SELECT DISTINCT ?item ?itemLabel ?sitelinks ?alpha2 ?alpha3 ?numeric ?regionCode ?currencyCode ?extension WHERE {",
    ...selectedPattern,
    "  ?item wikibase:sitelinks ?sitelinks.",
    ...sitelinkFilter,
    "  SERVICE wikibase:label { bd:serviceParam wikibase:language \"en\". }",
    "}",
    `ORDER BY DESC(?sitelinks) ${orderBy}`,
    `LIMIT ${String(family.limit)}`
  ].join("\n");
}

/** Fetches only class-scoped, English-labelled entity subsets, never the full Wikidata dump. */
export async function fetchWikidataPracticalEntities(options: FetchWikidataOptions = {}): Promise<readonly WikidataPracticalEntity[]> {
  const endpoint = options.endpoint ?? WIKIDATA_SPARQL_ENDPOINT;
  const families = options.families ?? WIKIDATA_PRACTICAL_FAMILIES;
  const totalLimit = Math.min(50_000, Math.max(1, Math.floor(options.totalLimit ?? 46_500)));
  const cacheDir = options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(cacheDir, "wikidata-practical-entities.json");
  if (options.forceRefresh !== true) {
    try {
      const cacheStat = await stat(cachePath);
      if (cacheStat.size === 0) throw new Error("wikidata.invalid_cache:empty_file");
      const cached = JSON.parse(await readFile(cachePath, "utf8")) as {
        readonly selectionPolicyVersion?: string;
        readonly entities?: readonly WikidataPracticalEntity[];
      };
      if (!Array.isArray(cached.entities)) throw new Error("wikidata.invalid_cache:missing_entities");
      if (cached.selectionPolicyVersion === WIKIDATA_SELECTION_POLICY_VERSION) {
        return cached.entities.slice(0, totalLimit);
      }
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }
  }

  const fetcher = options.fetchImpl ?? fetch;
  const byQid = new Map<string, WikidataPracticalEntity>();
  for (const family of families) {
    if (byQid.size >= totalLimit) break;
    const familyLimit = Math.min(family.limit, totalLimit - byQid.size);
    const queryFamily = { ...family, limit: familyLimit };
    const url = new URL(endpoint);
    url.searchParams.set("query", buildWikidataQuery(queryFamily));
    url.searchParams.set("format", "json");
    const response = await fetcher(url, { headers: { accept: "application/sparql-results+json", "user-agent": "fluxiq-knowledge-trainer/1.0" } });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500).replace(/\s+/gu, " ").trim();
      throw new Error(`wikidata.query_failed:${family.id}:${String(response.status)}:${detail}`);
    }
    const payload = await response.json() as WikidataSparqlResponse;
    const rows = payload.results?.bindings;
    if (rows === undefined) throw new Error(`wikidata.invalid_response:${family.id}`);
    for (const entity of parseWikidataBindings(rows, family)) {
      const prior = byQid.get(entity.qid);
      if (prior === undefined) byQid.set(entity.qid, entity);
      if (byQid.size >= totalLimit) break;
    }
  }
  const entities = [...byQid.values()].sort((left, right) => left.qid < right.qid ? -1 : left.qid > right.qid ? 1 : 0);
  await mkdir(cacheDir, { recursive: true });
  await writeFile(cachePath, `${JSON.stringify({
    selectionPolicyVersion: WIKIDATA_SELECTION_POLICY_VERSION,
    selectionPolicy: "English-labelled entities from the selected practical class roots and ISO/format code properties, ranked by Wikidata sitelinks descending with item id tie-breaks, capped at 50,000",
    entities
  }, null, 2)}\n`, "utf8");
  return entities;
}

/** Converts the curated Wikidata subset into internal node facts and lexicon entries. */
export function buildWikidataPracticalPack(entities: readonly WikidataPracticalEntity[], options: { readonly layer?: KnowledgeLayer; readonly maxEntities?: number } = {}): WikidataExtractionResult {
  const layer = options.layer ?? "l1_global";
  const maxEntities = Math.min(50_000, Math.max(1, Math.floor(options.maxEntities ?? 50_000)));
  const limited = entities.slice(0, maxEntities);
  const facts: KnowledgeFact[] = [];
  const lexicon: ConceptLexiconEntry[] = [];
  const seenFacts = new Set<string>();
  let filteredEntities = 0;
  let countryCodes = 0;
  let regionCodes = 0;
  let currencyCodes = 0;
  let fileFormats = 0;
  const seenLexiconIds = new Set<string>();

  const addFact = (predicate: string, args: readonly string[], identity: string): void => {
    if (seenFacts.has(identity)) return;
    seenFacts.add(identity);
    facts.push(knowledgeFactSchema.parse({
      id: `l1.wikidata.${identity.replace(/[^a-z0-9]+/giu, ".").replace(/^\.|\.$/gu, "")}`.slice(0, 180),
      predicate,
      args: args.map((value) => ({ kind: "literal", value })),
      layer,
      evidenceGrade: "promoted",
      source: WIKIDATA_PRACTICAL_SOURCE,
      license: WIKIDATA_STRUCTURED_DATA_LICENSE
    }));
  };

  for (const entity of limited) {
    const concept = canonicalConcept(entity.label);
    if (concept.length === 0 || !/^[a-z0-9_]+$/u.test(concept)) {
      filteredEntities += 1;
      continue;
    }
    const forms = [entity.label];
    addFact("wikidata_id", [concept, entity.qid], `id.${entity.qid}`);
    const familyLabel = WIKIDATA_PRACTICAL_FAMILIES.find((family) => family.id === entity.family)?.label ?? entity.family;
    addFact("is_a", [concept, familyLabel], `type.${entity.qid}.${familyLabel}`);

    if (entity.family === "country" && entity.alpha2 !== undefined) {
      const countryNode = `country_${entity.alpha2.toLowerCase()}`;
      forms.push(entity.alpha2, ...(entity.alpha3 !== undefined ? [entity.alpha3] : []));
      addFact("country_name", [countryNode, concept], `country-name.${entity.qid}`);
      addFact("country_code", [countryNode, entity.alpha2, entity.alpha3 ?? "", entity.numeric ?? ""], `country-code.${entity.qid}`);
      addFact("is_a", [countryNode, "country"], `country-kind.${entity.qid}`);
      countryCodes += 1;
      const lexiconId = `l1.wikidata.lex.${countryNode}`;
      if (!seenLexiconIds.has(lexiconId)) lexicon.push(conceptLexiconEntrySchema.parse({
        id: lexiconId,
        concept: countryNode,
        surfaceForms: [...new Set([...forms, ...(entity.numeric !== undefined ? [entity.numeric] : [])])],
        polarity: "neutral",
        partOfSpeech: "noun",
        layer,
        evidenceGrade: "promoted",
        matchWeight: 0.98,
        source: WIKIDATA_PRACTICAL_SOURCE,
        license: WIKIDATA_STRUCTURED_DATA_LICENSE
      }));
      seenLexiconIds.add(lexiconId);
    } else if (entity.family === "region" && entity.regionCode !== undefined) {
      const regionNode = `region_${entity.regionCode.toLowerCase().replace(/[^a-z0-9]+/gu, "_")}`;
      addFact("region_name", [regionNode, concept], `region-name.${entity.qid}`);
      addFact("region_code", [regionNode, entity.regionCode], `region-code.${entity.qid}`);
      addFact("is_a", [regionNode, "region"], `region-kind.${entity.qid}`);
      const lexiconId = `l1.wikidata.lex.${regionNode}`;
      if (!seenLexiconIds.has(lexiconId)) lexicon.push(conceptLexiconEntrySchema.parse({
        id: lexiconId,
        concept: regionNode,
        surfaceForms: [...new Set([...forms, entity.regionCode])],
        polarity: "neutral",
        partOfSpeech: "noun",
        layer,
        evidenceGrade: "promoted",
        matchWeight: 0.96,
        source: WIKIDATA_PRACTICAL_SOURCE,
        license: WIKIDATA_STRUCTURED_DATA_LICENSE
      }));
      seenLexiconIds.add(lexiconId);
      regionCodes += 1;
    } else if (entity.family === "currency" && entity.currencyCode !== undefined) {
      const code = entity.currencyCode;
      addFact("currency_code", [concept, code], `currency-code.${entity.qid}`);
      addFact("is_a", [concept, "currency"], `currency-kind.${entity.qid}`);
      addFact("unit_of", [code, "currency"], `currency-unit.${entity.qid}`);
      const lexiconId = `l1.wikidata.lex.currency.${code.toLowerCase()}`;
      if (!seenLexiconIds.has(lexiconId)) lexicon.push(conceptLexiconEntrySchema.parse({
        id: lexiconId,
        concept: code,
        surfaceForms: [...new Set([code, ...forms])],
        polarity: "neutral",
        partOfSpeech: "symbol",
        layer,
        evidenceGrade: "promoted",
        matchWeight: 0.99,
        source: WIKIDATA_PRACTICAL_SOURCE,
        license: WIKIDATA_STRUCTURED_DATA_LICENSE
      }));
      seenLexiconIds.add(lexiconId);
      currencyCodes += 1;
    } else {
      if (entity.fileExtension !== undefined) {
        addFact("file_extension", [concept, entity.fileExtension], `file-extension.${entity.qid}.${entity.fileExtension}`);
        forms.push(entity.fileExtension, `.${entity.fileExtension}`);
        fileFormats += 1;
      }
      const isStemFamily = WIKIDATA_STEM_FAMILY_IDS.has(entity.family);
      const filteredForms = isStemFamily
        ? [...new Set(forms)].filter((form) => form.trim().length >= 2)
        : [...new Set(forms)];
      if (filteredForms.length === 0) continue;
      lexicon.push(conceptLexiconEntrySchema.parse({
        id: `l1.wikidata.lex.${entity.qid.toLowerCase()}`,
        concept,
        surfaceForms: filteredForms,
        polarity: "neutral",
        partOfSpeech: "noun",
        layer,
        evidenceGrade: "promoted",
        matchWeight: isStemFamily ? 0.78 : 0.9,
        source: WIKIDATA_PRACTICAL_SOURCE,
        license: WIKIDATA_STRUCTURED_DATA_LICENSE
      }));
    }
  }

  const cleanFacts = filterDomainNeutralFacts(facts);
  const cleanLexicon = filterDomainNeutralLexicon(lexicon);
  return {
    facts: cleanFacts.kept,
    lexicon: cleanLexicon.kept,
    stats: { requestedLimit: maxEntities, entities: limited.length - filteredEntities, filteredEntities, countryCodes, regionCodes, currencyCodes, fileFormats }
  };
}
