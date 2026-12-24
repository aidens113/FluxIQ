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
  readonly includeAdverbs?: boolean;
  readonly validateSchemas?: boolean;
};

export type OewnExtractionStats = {
  readonly totalSynsets: number;
  readonly totalWords: number;
  readonly isAFacts: number;
  readonly partOfFacts: number;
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
 * `part_of`, `negates`) with full extraction statistics.
 */
export function parseOewnJson(
  input: OewnJsonInput,
  options: ParseOewnOptions = {}
): OewnExtractionResult {
  const layer = options.layer ?? "l1_global";
  const includeAdverbs = options.includeAdverbs === true;
  const validate = options.validateSchemas === true;

  type ParsedSynset = {
    readonly id: string;
    readonly concept: string;
    readonly pos: LexiconPartOfSpeech;
    readonly hypernyms: readonly string[];
    readonly meroParts: readonly string[];
  };

  type LexiconBucket = {
    readonly concept: string;
    readonly pos: LexiconPartOfSpeech;
    readonly forms: Set<string>;
  };

  const synsetMap = new Map<string, ParsedSynset>();
  const lexiconBuckets = new Map<string, LexiconBucket>();
  const allUniqueWords = new Set<string>();

  let totalSynsets = 0;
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
      const rawMembers = record.members ?? [];
      const cleanForms: string[] = [];

      for (const rawMember of rawMembers) {
        const normalized = normalizeSurfacePhrase(rawMember);
        if (normalized.length === 0) continue;
        allUniqueWords.add(normalized);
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

      const concept = toCanonicalConcept(primaryForm);
      if (concept.length === 0 || !isDomainNeutralText(concept)) {
        filteredOut += 1;
        continue;
      }

      const hypernyms: string[] = [...(record.hypernym ?? []), ...(record.instance_hypernym ?? [])];

      synsetMap.set(synsetId, { id: synsetId, concept, pos, hypernyms, meroParts: record.mero_part ?? [] });

      const bucketKey = `${pos}:${concept}`;
      let bucket = lexiconBuckets.get(bucketKey);
      if (bucket === undefined) {
        bucket = { concept, pos, forms: new Set<string>() };
        lexiconBuckets.set(bucketKey, bucket);
      }
      for (const form of cleanForms) bucket.forms.add(form);
    }
  }

  const facts: KnowledgeFact[] = [];
  const seenFactKeys = new Set<string>();
  let isAFacts = 0;
  let partOfFacts = 0;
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

  // Extract hypernym -> is_a and mero_part -> part_of (part is part_of whole)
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
  }

  // Extract sense-level antonyms -> negates facts and lexicon negatesConcepts
  const senseIdToConcept = new Map<string, string>();
  const antonymTargetsByConcept = new Map<string, Set<string>>();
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
          if (neutral) {
            senseIdToConcept.set(sense.id, concept);
          } else if (sense.synset !== undefined) {
            const fallback = synsetMap.get(sense.synset);
            if (fallback !== undefined) senseIdToConcept.set(sense.id, fallback.concept);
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
      isAFacts,
      partOfFacts,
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
  const includeAdverbs = options.includeAdverbs === true;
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
