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
  LexiconPartOfSpeech
} from "../../../packages/contracts/src/connections.ts";
import {
  isDomainNeutralFact,
  isDomainNeutralText,
  splitIdentifierWords
} from "../dataset-assembly/index.ts";
import { openZipBuffer } from "./zip-reader.ts";

/** Official Open English WordNet 2026 JSON release archive URL (CC BY 4.0). */
export const OEWN_2026_JSON_ZIP_URL =
  "https://github.com/globalwordnet/english-wordnet/releases/download/2026-edition/english-wordnet-2026-json.zip" as const;

export const OEWN_2026_SOURCE = "oewn-2026-json" as const;
export const OEWN_2026_LICENSE = "CC-BY-4.0" as const;

export type OewnSynsetRecord = {
  readonly definition?: readonly string[];
  readonly members?: readonly string[];
  readonly partOfSpeech?: string;
  readonly hypernym?: readonly string[];
  readonly instance_hypernym?: readonly string[];
  readonly mero_part?: readonly string[];
  readonly mero_member?: readonly string[];
  readonly mero_substance?: readonly string[];
  readonly causes?: readonly string[];
  readonly entails?: readonly string[];
  readonly similar?: readonly string[];
  readonly attribute?: readonly string[];
};

export type OewnSenseRecord = {
  readonly id?: string;
  readonly synset?: string;
  readonly antonym?: readonly string[];
};

export type OewnEntryPosRecord = {
  readonly sense?: readonly OewnSenseRecord[];
};

export type OewnJsonInput = {
  readonly synsetFiles: Readonly<Record<string, Readonly<Record<string, OewnSynsetRecord>>>>;
  readonly entryFiles?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, OewnEntryPosRecord>>>>>>;
};

export type FetchOewnArchiveOptions = {
  readonly url?: string;
  readonly cacheDir?: string;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
};

export type ParseOewnOptions = {
  readonly layer?: KnowledgeLayer;
  /** Defaults to `true` so frequency, degree, contrast, spatial, and temporal adverbs are included. */
  readonly includeAdverbs?: boolean;
  readonly validateSchemas?: boolean;
};

export type OewnExtractionStats = {
  readonly totalSynsets: number;
  readonly totalWords: number;
  readonly adverbSynsets: number;
  readonly isAFacts: number;
  readonly partOfFacts: number;
  readonly memberOfFacts: number;
  readonly causesFacts: number;
  readonly requiresFacts: number;
  readonly equivalentToFacts: number;
  readonly hasPropertyFacts: number;
  readonly antonymFacts: number;
  readonly lexiconEntries: number;
  readonly filteredOut: number;
};

export type OewnExtractionResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: OewnExtractionStats;
};

const SYNSET_FILE_PREFIXES = ["noun.", "verb.", "adj."] as const;

function mapPartOfSpeech(raw: string | undefined): LexiconPartOfSpeech | undefined {
  if (raw === "n") return "noun";
  if (raw === "v") return "verb";
  if (raw === "a" || raw === "s") return "adjective";
  if (raw === "r") return "adverb";
  return undefined;
}

function normalizeSurfacePhrase(raw: string): string {
  return raw.replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

function toCanonicalConcept(phrase: string): string {
  return splitIdentifierWords(phrase).join("_");
}

function buildRelationFact(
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
    source: OEWN_2026_SOURCE,
    license: OEWN_2026_LICENSE
  };
  return validate ? knowledgeFactSchema.parse(fact) : fact;
}

/**
 * Downloads and caches the official Open English WordNet 2026 JSON zip archive
 * under `.tmp/knowledge-trainer-cache/`.
 */
export async function fetchOewnArchive(
  options: FetchOewnArchiveOptions = {}
): Promise<Buffer> {
  const url = options.url ?? OEWN_2026_JSON_ZIP_URL;
  const cacheDir =
    options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(cacheDir, "english-wordnet-2026-json.zip");

  if (options.forceRefresh !== true) {
    try {
      return await readFile(cachePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw error;
    }
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`oewn_archive.fetch_failed:${String(response.status)}:${url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());

  await mkdir(cacheDir, { recursive: true });
  await writeFile(cachePath, bytes);
  return bytes;
}

/**
 * Parses an Open English WordNet 2026 JSON dataset (synset files + entry files)
 * into domain-neutral `ConceptLexiconEntry[]` and `KnowledgeFact[]` (`is_a`,
 * `part_of`, `member_of`, `causes`, `requires`, `equivalent_to`, `has_property`,
 * and `negates`) with full extraction statistics.
 */
export function parseOewnJson(
  input: OewnJsonInput,
  options: ParseOewnOptions = {}
): OewnExtractionResult {
  const layer = options.layer ?? "l1_global";
  const includeAdverbs = options.includeAdverbs !== false;
  const validate = options.validateSchemas === true;

  type RawParsedSynset = {
    readonly id: string;
    readonly rawConcept: string;
    readonly pos: LexiconPartOfSpeech;
    readonly cleanForms: readonly string[];
    readonly hypernyms: readonly string[];
    readonly meroParts: readonly string[];
    readonly meroMembers: readonly string[];
    readonly meroSubstances: readonly string[];
    readonly causes: readonly string[];
    readonly entails: readonly string[];
    readonly similars: readonly string[];
    readonly attributes: readonly string[];
  };

  type ParsedSynset = {
    readonly id: string;
    readonly concept: string;
    readonly rawConcept: string;
    readonly pos: LexiconPartOfSpeech;
    readonly hypernyms: readonly string[];
    readonly meroParts: readonly string[];
    readonly meroMembers: readonly string[];
    readonly meroSubstances: readonly string[];
    readonly causes: readonly string[];
    readonly entails: readonly string[];
    readonly similars: readonly string[];
    readonly attributes: readonly string[];
  };

  type LexiconBucket = {
    readonly concept: string;
    readonly pos: LexiconPartOfSpeech;
    readonly forms: Set<string>;
  };

  const rawSynsets: RawParsedSynset[] = [];
  const conceptSynsetCount = new Map<string, number>();
  const adjConceptSynsetCount = new Map<string, number>();
  const allUniqueWords = new Set<string>();

  let totalSynsets = 0;
  let adverbSynsets = 0;
  let filteredOut = 0;

  const sortedSynsetFiles = Object.keys(input.synsetFiles).sort();
  for (const fileName of sortedSynsetFiles) {
    const fileData = input.synsetFiles[fileName];
    if (fileData === undefined) continue;

    for (const [synsetId, record] of Object.entries(fileData)) {
      const pos = mapPartOfSpeech(record.partOfSpeech);
      if (pos === undefined) continue;
      if (pos === "adverb" && !includeAdverbs) continue;

      totalSynsets += 1;
      if (pos === "adverb") adverbSynsets += 1;
      const rawMembers = record.members ?? [];
      const cleanForms: string[] = [];

      for (const rawMember of rawMembers) {
        const normalized = normalizeSurfacePhrase(rawMember);
        if (normalized.length === 0) continue;
        allUniqueWords.add(normalized);
        if (pos === "adverb" && normalized.length < 2) {
          filteredOut += 1;
          continue;
        }
        if (!isDomainNeutralText(normalized)) {
          filteredOut += 1;
          continue;
        }
        cleanForms.push(normalized);
      }

      const primaryForm = cleanForms[0];
      if (primaryForm === undefined) {
        filteredOut += 1;
        continue;
      }

      const rawConcept = toCanonicalConcept(primaryForm);
      if (rawConcept.length === 0 || !isDomainNeutralText(rawConcept)) {
        filteredOut += 1;
        continue;
      }

      const hypernyms: string[] = [...(record.hypernym ?? []), ...(record.instance_hypernym ?? [])];

      rawSynsets.push({
        id: synsetId,
        rawConcept,
        pos,
        cleanForms,
        hypernyms,
        meroParts: record.mero_part ?? [],
        meroMembers: record.mero_member ?? [],
        meroSubstances: record.mero_substance ?? [],
        causes: record.causes ?? [],
        entails: record.entails ?? [],
        similars: record.similar ?? [],
        attributes: record.attribute ?? []
      });

      conceptSynsetCount.set(rawConcept, (conceptSynsetCount.get(rawConcept) ?? 0) + 1);
      if (pos === "adjective") {
        adjConceptSynsetCount.set(rawConcept, (adjConceptSynsetCount.get(rawConcept) ?? 0) + 1);
      }
    }
  }

  // Key polysemous/homograph synsets across all parts of speech by their OEWN synset ID
  // so distinct senses (e.g. `plasma` mineral vs state of matter, `gas` verb vs noun,
  // `left`/`right` direction vs legal/card senses) never collapse onto one bare lemma node.
  const synsetMap = new Map<string, ParsedSynset>();
  const lexiconBuckets = new Map<string, LexiconBucket>();
  for (const raw of rawSynsets) {
    const isAmbiguous = (conceptSynsetCount.get(raw.rawConcept) ?? 0) > 1;
    const synsetKey = raw.id.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
    const concept = isAmbiguous ? `${raw.rawConcept}__${synsetKey}` : raw.rawConcept;
    if (!isDomainNeutralText(concept)) {
      filteredOut += 1;
      continue;
    }

    synsetMap.set(raw.id, {
      id: raw.id,
      concept,
      rawConcept: raw.rawConcept,
      pos: raw.pos,
      hypernyms: raw.hypernyms,
      meroParts: raw.meroParts,
      meroMembers: raw.meroMembers,
      meroSubstances: raw.meroSubstances,
      causes: raw.causes,
      entails: raw.entails,
      similars: raw.similars,
      attributes: raw.attributes
    });

    const bucketKey = `${raw.pos}:${concept}`;
    let bucket = lexiconBuckets.get(bucketKey);
    if (bucket === undefined) {
      bucket = { concept, pos: raw.pos, forms: new Set<string>() };
      lexiconBuckets.set(bucketKey, bucket);
    }
    for (const form of raw.cleanForms) bucket.forms.add(form);
  }

  const facts: KnowledgeFact[] = [];
  const seenFactKeys = new Set<string>();
  let isAFacts = 0;
  let partOfFacts = 0;
  let memberOfFacts = 0;
  let causesFacts = 0;
  let requiresFacts = 0;
  let equivalentToFacts = 0;
  let hasPropertyFacts = 0;
  let antonymFacts = 0;

  const pushRelation = (prefix: string, predicate: string, subject: string, object: string): boolean => {
    if (subject.length === 0 || object.length === 0 || subject === object) return false;
    const key = `${predicate}:${subject}:${object}`;
    if (seenFactKeys.has(key)) return false;
    const fact = buildRelationFact(`l1.oewn.${prefix}.${subject}.${object}`, predicate, subject, object, layer, validate);
    if (!isDomainNeutralFact(fact)) {
      filteredOut += 1;
      return false;
    }
    seenFactKeys.add(key);
    facts.push(fact);
    return true;
  };

  // Extract hypernym -> is_a, mero_part/mero_substance -> part_of, mero_member -> member_of,
  // causes -> causes, entails -> requires, and adj->noun attribute -> has_property.
  for (const synset of synsetMap.values()) {
    for (const hypernymId of synset.hypernyms) {
      const parent = synsetMap.get(hypernymId);
      if (parent !== undefined && pushRelation("is_a", "is_a", synset.concept, parent.concept)) isAFacts += 1;
    }
    for (const partId of synset.meroParts) {
      const partSynset = synsetMap.get(partId);
      if (partSynset !== undefined && pushRelation("part_of", "part_of", partSynset.concept, synset.concept)) {
        partOfFacts += 1;
      }
    }
    for (const substanceId of synset.meroSubstances) {
      const substanceSynset = synsetMap.get(substanceId);
      if (
        substanceSynset !== undefined &&
        pushRelation("part_of", "part_of", substanceSynset.concept, synset.concept)
      ) {
        partOfFacts += 1;
      }
    }
    for (const memberId of synset.meroMembers) {
      const memberSynset = synsetMap.get(memberId);
      if (
        memberSynset !== undefined &&
        pushRelation("member_of", "member_of", memberSynset.concept, synset.concept)
      ) {
        memberOfFacts += 1;
      }
    }
    for (const causedId of synset.causes) {
      const causedSynset = synsetMap.get(causedId);
      if (causedSynset !== undefined && pushRelation("causes", "causes", synset.concept, causedSynset.concept)) {
        causesFacts += 1;
      }
    }
    for (const entailedId of synset.entails) {
      const entailedSynset = synsetMap.get(entailedId);
      if (
        entailedSynset !== undefined &&
        pushRelation("requires", "requires", synset.concept, entailedSynset.concept)
      ) {
        requiresFacts += 1;
      }
    }
    if (synset.pos === "adjective") {
      // OEWN `attribute` is 100% symmetric (adj <-> noun); emit adj -> noun only.
      for (const attrId of synset.attributes) {
        const target = synsetMap.get(attrId);
        if (
          target !== undefined &&
          target.pos === "noun" &&
          pushRelation("has_property", "has_property", synset.concept, target.concept)
        ) {
          hasPropertyFacts += 1;
        }
      }
    }
  }

  // Extract sense-level antonyms -> negates facts and lexicon negatesConcepts before `similar`
  // so antonym pairs can never be emitted as `equivalent_to`.
  const senseIdToConcept = new Map<string, string>();
  const antonymTargetsByConcept = new Map<string, Set<string>>();
  const antonymPairKeys = new Set<string>();
  const entryFiles = input.entryFiles ?? {};
  const sortedEntryFiles = Object.keys(entryFiles).sort();

  for (const fileName of sortedEntryFiles) {
    const fileEntries = entryFiles[fileName];
    if (fileEntries === undefined) continue;
    for (const [lemma, posRecords] of Object.entries(fileEntries)) {
      const normalized = normalizeSurfacePhrase(lemma);
      if (normalized.length === 0) continue;
      allUniqueWords.add(normalized);
      const concept = toCanonicalConcept(normalized);
      const neutral = concept.length > 0 && isDomainNeutralText(normalized) && isDomainNeutralText(concept);
      for (const posRecord of Object.values(posRecords)) {
        for (const sense of posRecord.sense ?? []) {
          if (sense.id === undefined) continue;
          if (sense.synset !== undefined) {
            const targetSynset = synsetMap.get(sense.synset);
            if (targetSynset !== undefined) {
              senseIdToConcept.set(sense.id, targetSynset.concept);
            }
          } else if (neutral && (conceptSynsetCount.get(concept) ?? 0) === 1) {
            senseIdToConcept.set(sense.id, concept);
          }
        }
      }
    }
  }

  for (const fileName of sortedEntryFiles) {
    const fileEntries = entryFiles[fileName];
    if (fileEntries === undefined) continue;
    for (const posRecords of Object.values(fileEntries)) {
      for (const posRecord of Object.values(posRecords)) {
        for (const sense of posRecord.sense ?? []) {
          if (sense.id === undefined || sense.antonym === undefined || sense.antonym.length === 0) continue;
          const sourceConcept = senseIdToConcept.get(sense.id);
          if (sourceConcept === undefined) continue;
          for (const targetSenseId of sense.antonym) {
            const targetConcept = senseIdToConcept.get(targetSenseId);
            if (targetConcept === undefined || targetConcept === sourceConcept) continue;
            if (pushRelation("negates", "negates", sourceConcept, targetConcept)) antonymFacts += 1;
            const [left, right] = sourceConcept < targetConcept ? [sourceConcept, targetConcept] : [targetConcept, sourceConcept];
            antonymPairKeys.add(`${left}\0${right}`);
            let targetSet = antonymTargetsByConcept.get(sourceConcept);
            if (targetSet === undefined) {
              targetSet = new Set<string>();
              antonymTargetsByConcept.set(sourceConcept, targetSet);
            }
            if (targetSet.size < 10) targetSet.add(targetConcept);
          }
        }
      }
    }
  }

  // Extract `similar` -> canonical undirected `equivalent_to(left, right)` ONLY when both
  // adjective concepts are monosemous (`adjConceptSynsetCount === 1`) and non-antonymous.
  // Projecting polysemous `similar` edges into transitive `equivalent_to` otherwise collapses
  // 8,218 adjectives (including true/false, good/bad, open/closed) into one bogus component.
  for (const synset of synsetMap.values()) {
    if (synset.pos !== "adjective") continue;
    if (adjConceptSynsetCount.get(synset.rawConcept) !== 1) continue;
    for (const similarId of synset.similars) {
      const target = synsetMap.get(similarId);
      if (target === undefined || target.pos !== "adjective") continue;
      if (target.concept === synset.concept) continue;
      if (adjConceptSynsetCount.get(target.rawConcept) !== 1) continue;
      const [left, right] = synset.concept < target.concept ? [synset.concept, target.concept] : [target.concept, synset.concept];
      if (antonymPairKeys.has(`${left}\0${right}`)) continue;
      if (pushRelation("equivalent_to", "equivalent_to", left, right)) {
        equivalentToFacts += 1;
      }
    }
  }

  // Materialize deduplicated & normalized lexicon entries
  const lexicon: ConceptLexiconEntry[] = [];
  for (const bucketKey of [...lexiconBuckets.keys()].sort()) {
    const bucket = lexiconBuckets.get(bucketKey);
    if (bucket === undefined) continue;
    const allForms = [...bucket.forms];
    const primary = allForms[0];
    if (primary === undefined) continue;
    const synonyms = allForms.slice(1);
    const negates = antonymTargetsByConcept.get(bucket.concept);
    const entry: ConceptLexiconEntry = {
      id: `l1.oewn.lex.${bucket.pos}.${bucket.concept}`,
      concept: bucket.concept,
      surfaceForms: [primary],
      polarity: "neutral",
      partOfSpeech: bucket.pos,
      layer,
      evidenceGrade: "linguistic_hypothesis",
      matchWeight: 0.85,
      ...(synonyms.length > 0 ? { synonyms } : {}),
      ...(negates !== undefined && negates.size > 0 ? { negatesConcepts: [...negates].sort() } : {}),
      source: OEWN_2026_SOURCE,
      license: OEWN_2026_LICENSE
    };
    lexicon.push(validate ? conceptLexiconEntrySchema.parse(entry) : entry);
  }

  return {
    facts,
    lexicon,
    stats: {
      totalSynsets,
      totalWords: allUniqueWords.size,
      adverbSynsets,
      isAFacts,
      partOfFacts,
      memberOfFacts,
      causesFacts,
      requiresFacts,
      equivalentToFacts,
      hasPropertyFacts,
      antonymFacts,
      lexiconEntries: lexicon.length,
      filteredOut
    }
  };
}

/**
 * Reads an Open English WordNet 2026 JSON zip buffer directly via the zero-dependency
 * `openZipBuffer` reader and extracts all domain-neutral synsets, relations, and lexicon items.
 */
export function parseOewnArchiveBuffer(
  zipBuffer: Uint8Array,
  options: ParseOewnOptions = {}
): OewnExtractionResult {
  const archive = openZipBuffer(zipBuffer);
  const includeAdverbs = options.includeAdverbs !== false;
  const synsetFiles: Record<string, Readonly<Record<string, OewnSynsetRecord>>> = {};
  const entryFiles: Record<string, Readonly<Record<string, Readonly<Record<string, OewnEntryPosRecord>>>>> = {};

  for (const entry of archive.listEntries()) {
    if (entry.isDirectory || !entry.name.endsWith(".json")) continue;
    const baseName = path.posix.basename(entry.name);
    const isSynset =
      SYNSET_FILE_PREFIXES.some((prefix) => baseName.startsWith(prefix)) ||
      (includeAdverbs && baseName.startsWith("adv."));

    if (isSynset) {
      synsetFiles[baseName] = JSON.parse(archive.readEntryText(entry.name)) as Readonly<Record<string, OewnSynsetRecord>>;
    } else if (baseName.startsWith("entries-")) {
      entryFiles[baseName] = JSON.parse(archive.readEntryText(entry.name)) as Readonly<
        Record<string, Readonly<Record<string, OewnEntryPosRecord>>>
      >;
    }
  }

  return parseOewnJson({ synsetFiles, entryFiles }, options);
}
