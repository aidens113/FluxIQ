import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import { createGunzip } from "node:zlib";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { conceptLexiconEntrySchema, knowledgeFactSchema } from "../../../packages/contracts/src/connections.ts";
import type { ConceptLexiconEntry, KnowledgeFact, KnowledgeLayer, LexiconPartOfSpeech } from "../../../packages/contracts/src/connections.ts";
import { filterDomainNeutralFacts, filterDomainNeutralLexicon, splitIdentifierWords } from "../dataset-assembly/index.ts";

export const CONCEPTNET_5_7_ASSERTIONS_URL = "https://s3.amazonaws.com/conceptnet/downloads/2019/edges/conceptnet-assertions-5.7.0.csv.gz" as const;
export const CONCEPTNET_5_7_SOURCE = "conceptnet-5.7.0-english-relations" as const;
export const CONCEPTNET_LICENSE = "CC-BY-SA-4.0" as const;
export const CONCEPTNET_RELATION_MAP: Readonly<Record<string, string>> = {
  UsedFor: "used_for",
  HasPrerequisite: "has_prerequisite",
  Causes: "causes",
  CapableOf: "capable_of",
  Antonym: "negates"
};

export type ConceptNetNode = { readonly concept: string; readonly surface: string; readonly partOfSpeech?: LexiconPartOfSpeech };
export type ConceptNetExtractionOptions = { readonly layer?: KnowledgeLayer };
export type ConceptNetExtractionResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: { readonly sourceLines: number; readonly matchedAssertions: number; readonly filteredAssertions: number; readonly facts: number; readonly lexiconEntries: number };
};
export type FetchConceptNetOptions = { readonly url?: string; readonly cacheDir?: string; readonly forceRefresh?: boolean; readonly fetchImpl?: typeof fetch };

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function parseEnglishNode(uri: string): ConceptNetNode | undefined {
  const parts = uri.split("/");
  if (parts[1] !== "c" || parts[2] !== "en" || parts[3] === undefined) return undefined;
  const slug = new URLSearchParams(`slug=${parts[3]}`).get("slug");
  if (slug === null || slug.includes("\uFFFD")) return undefined;
  const words = splitIdentifierWords(slug.replace(/_/g, " "));
  if (words.length === 0) return undefined;
  const concept = words.join("_");
  const partOfSpeech = ({ n: "noun", v: "verb", a: "adjective", s: "adjective", r: "adverb" } as const)[parts[4] ?? ""];
  return {
    concept,
    surface: words.join(" "),
    ...(partOfSpeech !== undefined ? { partOfSpeech } : {})
  };
}

function factId(predicate: string, subject: string, object: string): string {
  const digest = createHash("sha256").update(`${predicate}\u0000${subject}\u0000${object}`).digest("hex").slice(0, 24);
  return `l1.conceptnet.${digest}`;
}

/** Converts English assertions from the official 5.7 TSV stream to canonical FluxIQ facts. */
export async function parseConceptNetAssertionLines(
  lines: Iterable<string> | AsyncIterable<string>,
  options: ConceptNetExtractionOptions = {}
): Promise<ConceptNetExtractionResult> {
  const layer = options.layer ?? "l1_global";
  const sourceFacts = new Map<string, KnowledgeFact>();
  const lexical = new Map<string, { readonly concept: string; readonly pos?: LexiconPartOfSpeech; readonly forms: Set<string> }>();
  let sourceLines = 0;
  let matchedAssertions = 0;

  for await (const line of lines) {
    sourceLines += 1;
    const fields = line.split("\t");
    if (fields.length < 5) continue;
    const relationUri = fields[1];
    const subjectUri = fields[2];
    const objectUri = fields[3];
    const metadataRaw = fields[4];
    if (relationUri === undefined || subjectUri === undefined || objectUri === undefined || metadataRaw === undefined) continue;
    const relationName = relationUri.slice(relationUri.lastIndexOf("/") + 1);
    const predicate = CONCEPTNET_RELATION_MAP[relationName];
    if (predicate === undefined) continue;
    const subject = parseEnglishNode(subjectUri);
    const object = parseEnglishNode(objectUri);
    if (subject === undefined || object === undefined) continue;

    let weight = 1;
    const metadata = JSON.parse(metadataRaw) as { readonly weight?: unknown };
    if (typeof metadata.weight === "number" && Number.isFinite(metadata.weight)) weight = metadata.weight;

    matchedAssertions += 1;
    const id = factId(predicate, subject.concept, object.concept);
    if (!sourceFacts.has(id)) {
      sourceFacts.set(id, knowledgeFactSchema.parse({
        id,
        predicate,
        args: [{ kind: "literal", value: subject.concept }, { kind: "literal", value: object.concept }],
        layer,
        evidenceGrade: "hypothesis",
        source: CONCEPTNET_5_7_SOURCE,
        license: CONCEPTNET_LICENSE,
        metadata: { sourceWeight: weight }
      }));
    }
    for (const node of [subject, object]) {
      const key = `${node.concept}|${node.partOfSpeech ?? ""}`;
      let entry = lexical.get(key);
      if (entry === undefined) {
        entry = { concept: node.concept, ...(node.partOfSpeech !== undefined ? { pos: node.partOfSpeech } : {}), forms: new Set<string>() };
        lexical.set(key, entry);
      }
      entry.forms.add(node.surface);
    }
  }

  const facts = [...sourceFacts.values()];
  const lexicon = [...lexical.entries()].map(([key, entry]) => conceptLexiconEntrySchema.parse({
    id: `l1.conceptnet.lex.${createHash("sha256").update(key).digest("hex").slice(0, 20)}`,
    concept: entry.concept,
    surfaceForms: [...entry.forms].sort(),
    polarity: "neutral",
    ...(entry.pos !== undefined ? { partOfSpeech: entry.pos } : {}),
    layer,
    evidenceGrade: "hypothesis",
    matchWeight: 0.8,
    source: CONCEPTNET_5_7_SOURCE,
    license: CONCEPTNET_LICENSE
  }));
  const cleanFacts = filterDomainNeutralFacts(facts);
  const cleanLexicon = filterDomainNeutralLexicon(lexicon);
  return {
    facts: cleanFacts.kept,
    lexicon: cleanLexicon.kept,
    stats: {
      sourceLines,
      matchedAssertions,
      filteredAssertions: facts.length - cleanFacts.kept.length,
      facts: cleanFacts.kept.length,
      lexiconEntries: cleanLexicon.kept.length
    }
  };
}

/** Downloads and caches the official compressed ConceptNet 5.7 assertion file. */
export async function fetchConceptNetAssertions(options: FetchConceptNetOptions = {}): Promise<string> {
  const url = options.url ?? CONCEPTNET_5_7_ASSERTIONS_URL;
  const cacheDir = options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache");
  const cachePath = path.join(cacheDir, "conceptnet-assertions-5.7.0.csv.gz");
  if (options.forceRefresh !== true) {
    try {
      if ((await stat(cachePath)).size > 0) return cachePath;
      throw new Error("conceptnet.invalid_cache:empty_file");
    } catch (error) {
      if (!isMissingFileError(error)) throw error;
    }
  }
  await mkdir(cacheDir, { recursive: true });
  const response = await (options.fetchImpl ?? fetch)(url);
  if (!response.ok || response.body === null) throw new Error(`conceptnet.download_failed:${String(response.status)}`);
  const temporaryPath = `${cachePath}.partial`;
  await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>), createWriteStream(temporaryPath));
  await rename(temporaryPath, cachePath);
  return cachePath;
}

/** Reads a cached gzip stream without expanding the complete dump into memory. */
export async function loadConceptNetAssertions(path: string, options: ConceptNetExtractionOptions = {}): Promise<ConceptNetExtractionResult> {
  const input = createReadStream(path).pipe(createGunzip());
  const lines = createInterface({ input, crlfDelay: Infinity });
  return parseConceptNetAssertionLines(lines, options);
}
