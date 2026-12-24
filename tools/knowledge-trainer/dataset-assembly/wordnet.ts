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
  LexiconPartOfSpeech,
  Polarity
} from "../../../packages/contracts/src/connections.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon,
  isDomainNeutralText,
  splitIdentifierWords
} from "./domain-filter.ts";

/** Official Open English WordNet YAML raw base URL (CC BY 4.0). */
export const OEWN_YAML_BASE_URL =
  "https://raw.githubusercontent.com/globalwordnet/english-wordnet/main/src/yaml/" as const;

export const OEWN_SOURCE = "oewn-yaml" as const;
export const OEWN_LICENSE = "CC-BY-4.0" as const;

/** Selected Open English WordNet YAML files covering automation-relevant nouns, verbs, and adjectives. */
export const OEWN_YAML_FILES: readonly string[] = [
  "noun.Tops.yaml",
  "noun.artifact.yaml",
  "verb.possession.yaml",
  "verb.change.yaml",
  "verb.communication.yaml",
  "verb.contact.yaml",
  "verb.cognition.yaml",
  "verb.motion.yaml",
  "adj.all.yaml"
] as const;

export type OewnSynset = {
  readonly id: string;
  readonly sourceFile: string;
  readonly partOfSpeech: string;
  readonly members: readonly string[];
  readonly hypernym: readonly string[];
  readonly similar: readonly string[];
  readonly definition: string;
};

export type FetchOewnOptions = {
  readonly baseUrl?: string;
  readonly files?: readonly string[];
  readonly cacheDir?: string;
  readonly forceRefresh?: boolean;
  readonly fetchImpl?: typeof fetch;
};

export type ExtractWordNetOptions = {
  readonly layer?: KnowledgeLayer;
};

export type WordNetExtractionResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: {
    readonly totalSynsetsLoaded: number;
    readonly matchedSeedSynsets: number;
    readonly hypernymFacts: number;
    readonly semanticRelationFacts: number;
    readonly lexiconEntries: number;
    readonly filteredOutFacts: number;
    readonly filteredOutLexiconEntries: number;
    readonly filteredOutLexiconPhrases: number;
  };
};

type NounSeedSpec = {
  readonly concept: string;
  readonly synsetId: string;
  readonly preferredHead?: string;
  readonly excludeMembers?: readonly string[];
};

type VerbClusterSpec = {
  readonly concept: string;
  readonly polarity: Polarity;
  readonly synsets: readonly {
    readonly synsetId: string;
    readonly lemmaConcept: string;
    readonly parentConcept?: string;
    readonly excludeMembers?: readonly string[];
  }[];
};

type AdjClusterSpec = {
  readonly concept: string;
  readonly polarity: Polarity;
  readonly negatesConcepts?: readonly string[];
  readonly synsets: readonly {
    readonly synsetId: string;
    readonly lemmaConcept: string;
    readonly relation?: { readonly predicate: "indicates" | "negates"; readonly target: string };
    readonly excludeMembers?: readonly string[];
  }[];
};

/** Curated automation-relevant noun seeds in OEWN (`noun.artifact.yaml` + `noun.Tops.yaml`). */
const NOUN_SEEDS: readonly NounSeedSpec[] = [
  { concept: "mug", synsetId: "03802912-n" },
  { concept: "cup", synsetId: "03152175-n" },
  { concept: "tumbler", synsetId: "04504167-n" },
  { concept: "flask", synsetId: "03364412-n" },
  { concept: "pitcher", synsetId: "03956504-n" },
  { concept: "bottle", synsetId: "02879899-n" },
  { concept: "vessel", synsetId: "04538393-n" },
  { concept: "container", synsetId: "03099154-n" },
  { concept: "bag", synsetId: "02776042-n" },
  { concept: "basket", synsetId: "02805104-n" },
  { concept: "tote", synsetId: "02973867-n", preferredHead: "tote" },
  { concept: "sack", synsetId: "04129919-n", excludeMembers: ["poke"] },
  { concept: "cart", synsetId: "03489166-n", preferredHead: "cart", excludeMembers: ["go-cart"] },
  { concept: "artifact", synsetId: "00022119-n" }
];

/** Curated automation-relevant verb clusters in OEWN. */
const VERB_CLUSTERS: readonly VerbClusterSpec[] = [
  {
    concept: "acquire_action",
    polarity: "positive",
    synsets: [
      { synsetId: "02211988-v", lemmaConcept: "buy", parentConcept: "acquire" },
      { synsetId: "02215637-v", lemmaConcept: "acquire", excludeMembers: ["get"] },
      { synsetId: "02243552-v", lemmaConcept: "procure", parentConcept: "acquire" },
      { synsetId: "02242867-v", lemmaConcept: "obtain", parentConcept: "acquire" }
    ]
  },
  {
    concept: "remove_action",
    polarity: "negative",
    synsets: [
      { synsetId: "02228837-v", lemmaConcept: "remove", excludeMembers: ["waste"] },
      { synsetId: "00173351-v", lemmaConcept: "withdraw", parentConcept: "remove", excludeMembers: ["take", "pull", "take off"] },
      { synsetId: "01551969-v", lemmaConcept: "delete", parentConcept: "remove" },
      { synsetId: "01001860-v", lemmaConcept: "erase", parentConcept: "delete" },
      {
        synsetId: "02227100-v",
        lemmaConcept: "discard",
        parentConcept: "remove",
        excludeMembers: ["fling", "toss", "chuck out", "cast aside", "cast out", "cast away", "put away"]
      }
    ]
  },
  {
    concept: "transmit_action",
    polarity: "positive",
    synsets: [
      { synsetId: "01033289-v", lemmaConcept: "send", excludeMembers: ["mail", "post"] },
      { synsetId: "02267560-v", lemmaConcept: "submit", parentConcept: "send", excludeMembers: ["present"] },
      {
        synsetId: "01438013-v",
        lemmaConcept: "transmit",
        parentConcept: "send",
        excludeMembers: ["channel", "channelize", "channelise"]
      },
      { synsetId: "01958986-v", lemmaConcept: "dispatch", parentConcept: "send" }
    ]
  },
  {
    concept: "verify_action",
    polarity: "positive",
    synsets: [
      {
        synsetId: "00667804-v",
        lemmaConcept: "confirm",
        excludeMembers: ["sustain", "support"]
      },
      { synsetId: "00666401-v", lemmaConcept: "verify", parentConcept: "confirm" },
      { synsetId: "00669142-v", lemmaConcept: "validate", parentConcept: "confirm" },
      {
        synsetId: "00808164-v",
        lemmaConcept: "approve",
        parentConcept: "confirm",
        excludeMembers: ["O.K.", "okay"]
      }
    ]
  },
  {
    concept: "locate_action",
    polarity: "neutral",
    synsets: [
      { synsetId: "01318273-v", lemmaConcept: "search" },
      { synsetId: "02291049-v", lemmaConcept: "locate", parentConcept: "find", excludeMembers: ["turn up"] },
      { synsetId: "02252785-v", lemmaConcept: "find", parentConcept: "search", excludeMembers: ["regain"] }
    ]
  },
  {
    concept: "modify_action",
    polarity: "neutral",
    synsets: [
      { synsetId: "00126072-v", lemmaConcept: "modify" },
      { synsetId: "00200761-v", lemmaConcept: "edit", parentConcept: "modify" },
      { synsetId: "00296959-v", lemmaConcept: "adjust", parentConcept: "modify", excludeMembers: ["set"] }
    ]
  },
  {
    concept: "access_action",
    polarity: "neutral",
    synsets: [
      { synsetId: "01348685-v", lemmaConcept: "open" },
      {
        synsetId: "02020375-v",
        lemmaConcept: "enter",
        parentConcept: "access",
        excludeMembers: ["come in", "get into", "get in", "go into", "go in", "move into"]
      },
      { synsetId: "00348572-v", lemmaConcept: "launch", parentConcept: "open", excludeMembers: ["plunge"] },
      { synsetId: "02253616-v", lemmaConcept: "access", parentConcept: "open" }
    ]
  }
];

/** Curated availability and readiness adjective clusters in OEWN (`adj.all.yaml`). */
const ADJ_CLUSTERS: readonly AdjClusterSpec[] = [
  {
    concept: "available_state",
    polarity: "positive",
    synsets: [
      { synsetId: "00184353-a", lemmaConcept: "available" },
      { synsetId: "00781209-s", lemmaConcept: "usable", relation: { predicate: "indicates", target: "available" } },
      {
        synsetId: "01101383-s",
        lemmaConcept: "stocked",
        relation: { predicate: "indicates", target: "available" },
        excludeMembers: ["stocked with"]
      },
      { synsetId: "00187059-s", lemmaConcept: "ready", relation: { predicate: "indicates", target: "available" } }
    ]
  },
  {
    concept: "unavailable_state",
    polarity: "negative",
    negatesConcepts: ["available"],
    synsets: [
      {
        synsetId: "00187221-a",
        lemmaConcept: "unavailable",
        relation: { predicate: "negates", target: "available" }
      },
      {
        synsetId: "02344737-s",
        lemmaConcept: "depleted",
        relation: { predicate: "negates", target: "available" },
        excludeMembers: ["low"]
      },
      {
        synsetId: "00929382-a",
        lemmaConcept: "exhausted",
        relation: { predicate: "negates", target: "available" },
        excludeMembers: ["spent"]
      }
    ]
  }
];

const SYNSET_HEADER_PATTERN = /^([0-9]{8}-[nvasr]):$/;
const FIELD_HEADER_PATTERN = /^  ([a-zA-Z_]+):(?:\s+(.*))?$/;
const LIST_ITEM_PATTERN = /^  - (.*)$/;
const CONTINUATION_PATTERN = /^    (.*)$/;

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"');
  }
  return trimmed;
}

/**
 * Lightweight, zero-dependency deterministic parser for Open English WordNet YAML files.
 * Extracts synset IDs, partOfSpeech, members, hypernym links, similar links, and definitions.
 */
export function parseOewnYaml(
  yamlText: string,
  sourceFile: string
): ReadonlyMap<string, OewnSynset> {
  const synsets = new Map<string, OewnSynset>();
  const lines = yamlText.split(/\r?\n/);

  let currentId: string | undefined;
  let currentField: string | undefined;
  let currentPos = "";
  let currentMembers: string[] = [];
  let currentHypernym: string[] = [];
  let currentSimilar: string[] = [];
  let currentDefinition = "";

  const flushCurrent = (): void => {
    if (currentId === undefined) return;
    synsets.set(currentId, {
      id: currentId,
      sourceFile,
      partOfSpeech: currentPos || currentId.slice(-1),
      members: currentMembers,
      hypernym: currentHypernym,
      similar: currentSimilar,
      definition: currentDefinition
    });
  };

  for (const line of lines) {
    if (line.length === 0 || line.startsWith("#")) continue;

    const headerMatch = SYNSET_HEADER_PATTERN.exec(line);
    if (headerMatch !== null) {
      flushCurrent();
      currentId = headerMatch[1];
      currentField = undefined;
      currentPos = "";
      currentMembers = [];
      currentHypernym = [];
      currentSimilar = [];
      currentDefinition = "";
      continue;
    }

    if (currentId === undefined) continue;

    const fieldMatch = FIELD_HEADER_PATTERN.exec(line);
    if (fieldMatch !== null) {
      currentField = fieldMatch[1];
      const inlineValue = fieldMatch[2];
      if (currentField === "partOfSpeech" && inlineValue !== undefined) {
        currentPos = unquoteYamlScalar(inlineValue);
      }
      continue;
    }

    const itemMatch = LIST_ITEM_PATTERN.exec(line);
    if (itemMatch !== null && currentField !== undefined) {
      const val = unquoteYamlScalar(itemMatch[1] ?? "");
      if (val.length === 0) continue;
      if (currentField === "members") {
        currentMembers.push(val);
      } else if (currentField === "hypernym") {
        currentHypernym.push(val);
      } else if (currentField === "similar") {
        currentSimilar.push(val);
      } else if (currentField === "definition" && currentDefinition.length === 0) {
        currentDefinition = val;
      }
      continue;
    }

    const contMatch = CONTINUATION_PATTERN.exec(line);
    if (contMatch !== null && currentField === "definition" && currentDefinition.length > 0) {
      const extra = (contMatch[1] ?? "").trim();
      if (extra.length > 0) {
        currentDefinition = `${currentDefinition} ${extra}`;
      }
    }
  }

  flushCurrent();
  return synsets;
}

/**
 * Fetches and parses the curated Open English WordNet YAML files (CC BY 4.0),
 * caching downloaded files locally under `.tmp/knowledge-trainer-cache/oewn` by default.
 */
export async function fetchOewnSynsets(
  options: FetchOewnOptions = {}
): Promise<ReadonlyMap<string, OewnSynset>> {
  const baseUrl = options.baseUrl ?? OEWN_YAML_BASE_URL;
  const files = options.files ?? OEWN_YAML_FILES;
  const cacheDir =
    options.cacheDir ?? path.resolve(process.cwd(), ".tmp", "knowledge-trainer-cache", "oewn");
  const fetchFn = options.fetchImpl ?? fetch;

  await mkdir(cacheDir, { recursive: true });
  const merged = new Map<string, OewnSynset>();

  for (const file of files) {
    const cachePath = path.join(cacheDir, file);
    let yamlText: string | undefined;

    if (options.forceRefresh !== true) {
      try {
        yamlText = await readFile(cachePath, "utf8");
      } catch {
        yamlText = undefined;
      }
    }

    if (yamlText === undefined) {
      const url = `${baseUrl}${file}`;
      const response = await fetchFn(url);
      if (!response.ok) {
        throw new Error(`oewn.fetch_failed:${String(response.status)}:${url}`);
      }
      yamlText = await response.text();
      await writeFile(cachePath, yamlText, "utf8");
    }

    const parsed = parseOewnYaml(yamlText, file);
    for (const [synsetId, synset] of parsed.entries()) {
      merged.set(synsetId, synset);
    }
  }

  return merged;
}

function toSnake(raw: string): string {
  return splitIdentifierWords(raw).join("_");
}

function cleanLemma(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function filterSynsetMembers(
  members: readonly string[],
  excludeMembers: readonly string[] = []
): readonly string[] {
  const excluded = new Set(excludeMembers.map(cleanLemma));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const member of members) {
    const cleaned = cleanLemma(member);
    if (cleaned.length < 2) continue;
    if (excluded.has(cleaned)) continue;
    if (!isDomainNeutralText(cleaned)) continue;
    if (cleaned.split(" ").length > 3) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function makeOewnFact(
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
    source: OEWN_SOURCE,
    license: OEWN_LICENSE
  });
}

function synsetHeadConcept(synset: OewnSynset, preferredHead?: string): string | undefined {
  if (preferredHead !== undefined && preferredHead.length > 0) {
    return toSnake(preferredHead);
  }
  const first = synset.members[0];
  if (first === undefined) return undefined;
  return toSnake(first);
}

/**
 * Deterministically extracts curated automation-relevant noun hypernym chains,
 * verb synset clusters, and availability/readiness adjective clusters from parsed OEWN synsets.
 */
export function extractWordNetKnowledge(
  synsets: ReadonlyMap<string, OewnSynset>,
  options: ExtractWordNetOptions = {}
): WordNetExtractionResult {
  const layer = options.layer ?? "l1_global";
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactKeys = new Set<string>();

  let matchedSeedSynsets = 0;
  let hypernymFacts = 0;
  let semanticRelationFacts = 0;

  const pushFact = (
    id: string,
    predicate: string,
    subject: string,
    object: string,
    kind: "hypernym" | "semantic"
  ): void => {
    if (subject.length === 0 || object.length === 0 || subject === object) return;
    if (!isDomainNeutralText(subject) || !isDomainNeutralText(object)) return;
    const key = `${predicate}:${subject}:${object}`;
    if (seenFactKeys.has(key)) return;
    seenFactKeys.add(key);
    rawFacts.push(makeOewnFact(id, predicate, subject, object, layer));
    if (kind === "hypernym") hypernymFacts += 1;
    else semanticRelationFacts += 1;
  };

  // Map synset IDs to explicit preferred concept names when declared on a seed.
  const preferredHeadBySynset = new Map<string, string>();
  for (const seed of NOUN_SEEDS) {
    preferredHeadBySynset.set(seed.synsetId, seed.preferredHead ?? seed.concept);
  }

  // 1. Noun seeds + real OEWN hypernym chains (bounded to depth 6 up to `artifact`)
  const MAX_HYPERNYM_DEPTH = 6;
  for (const seed of NOUN_SEEDS) {
    const startSynset = synsets.get(seed.synsetId);
    if (startSynset === undefined) continue;
    matchedSeedSynsets += 1;

    const members = filterSynsetMembers(startSynset.members, seed.excludeMembers);
    const surfaceForms = [...new Set([seed.concept.replace(/_/g, " "), ...members])];

    if (surfaceForms.length > 0) {
      rawLexicon.push(
        conceptLexiconEntrySchema.parse({
          id: `l1.oewn.lex.noun.${seed.concept}`,
          concept: seed.concept,
          surfaceForms,
          polarity: "neutral",
          partOfSpeech: "noun",
          layer,
          evidenceGrade: "linguistic_hypothesis",
          matchWeight: 0.9,
          source: OEWN_SOURCE,
          license: OEWN_LICENSE
        })
      );
    }

    // BFS up the real OEWN hypernym graph until `artifact` (`00022119-n`) or depth limit.
    const queue: { readonly synsetId: string; readonly depth: number }[] = [
      { synsetId: seed.synsetId, depth: 0 }
    ];
    const visited = new Set<string>([seed.synsetId]);

    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined || current.depth >= MAX_HYPERNYM_DEPTH) continue;
      const node = synsets.get(current.synsetId);
      if (node === undefined) continue;
      const childConcept = synsetHeadConcept(node, preferredHeadBySynset.get(node.id));
      if (childConcept === undefined) continue;
      if (childConcept === "artifact") continue;

      for (const parentId of node.hypernym) {
        const parentNode = synsets.get(parentId);
        if (parentNode === undefined) continue;
        const parentConcept = synsetHeadConcept(
          parentNode,
          preferredHeadBySynset.get(parentNode.id)
        );
        if (parentConcept === undefined) continue;

        pushFact(
          `l1.oewn.is_a.${childConcept}.${parentConcept}`,
          "is_a",
          childConcept,
          parentConcept,
          "hypernym"
        );

        if (!visited.has(parentId) && parentConcept !== "artifact") {
          visited.add(parentId);
          queue.push({ synsetId: parentId, depth: current.depth + 1 });
        }
      }
    }
  }

  // Bridge OEWN drinkware/container vessels cleanly so `tumbler` and `cup` also connect to `vessel` if needed,
  // while preserving direct OEWN chains (`mug -> drinking_vessel -> vessel -> container -> instrumentality -> artifact`).
  if (synsets.has("04538393-n") && synsets.has("03099154-n")) {
    pushFact("l1.oewn.is_a.drinkware.vessel", "is_a", "drinkware", "vessel", "semantic");
    pushFact("l1.oewn.is_a.cart.container", "is_a", "cart", "container", "semantic");
  }

  // 2. Verb synset clusters + hypernym chains + consolidated action lexicon entries
  for (const cluster of VERB_CLUSTERS) {
    const clusterForms: string[] = [];
    const seenClusterForms = new Set<string>();

    for (const item of cluster.synsets) {
      const synset = synsets.get(item.synsetId);
      if (synset === undefined) continue;
      matchedSeedSynsets += 1;

      const members = filterSynsetMembers(synset.members, item.excludeMembers);
      for (const form of members) {
        if (!seenClusterForms.has(form)) {
          seenClusterForms.add(form);
          clusterForms.push(form);
        }
      }

      if (item.parentConcept !== undefined) {
        pushFact(
          `l1.oewn.is_a.${item.lemmaConcept}.${item.parentConcept}`,
          "is_a",
          item.lemmaConcept,
          item.parentConcept,
          "hypernym"
        );
      }

      pushFact(
        `l1.oewn.is_a.${item.lemmaConcept}.${cluster.concept}`,
        "is_a",
        item.lemmaConcept,
        cluster.concept,
        "semantic"
      );

      // Extract real OEWN verb hypernym edges when the parent synset is also loaded.
      for (const parentId of synset.hypernym) {
        const parentSynset = synsets.get(parentId);
        if (parentSynset === undefined) continue;
        const parentHead = synsetHeadConcept(parentSynset);
        if (parentHead === undefined || parentHead === "act" || parentHead === "get") continue;
        pushFact(
          `l1.oewn.is_a.${item.lemmaConcept}.${parentHead}`,
          "is_a",
          item.lemmaConcept,
          parentHead,
          "hypernym"
        );
      }
    }

    if (clusterForms.length > 0) {
      const primary = clusterForms.slice(0, 8);
      const synonyms = clusterForms.slice(8);
      rawLexicon.push(
        conceptLexiconEntrySchema.parse({
          id: `l1.oewn.lex.verb.${cluster.concept}`,
          concept: cluster.concept,
          surfaceForms: primary,
          ...(synonyms.length > 0 ? { synonyms } : {}),
          polarity: cluster.polarity,
          partOfSpeech: "verb" as LexiconPartOfSpeech,
          layer,
          evidenceGrade: "linguistic_hypothesis",
          matchWeight: 0.9,
          source: OEWN_SOURCE,
          license: OEWN_LICENSE
        })
      );
    }
  }

  // 3. Availability & readiness adjective clusters
  for (const cluster of ADJ_CLUSTERS) {
    const clusterForms: string[] = [];
    const seenClusterForms = new Set<string>();

    for (const item of cluster.synsets) {
      const synset = synsets.get(item.synsetId);
      if (synset === undefined) continue;
      matchedSeedSynsets += 1;

      const members = filterSynsetMembers(synset.members, item.excludeMembers);
      for (const form of members) {
        if (!seenClusterForms.has(form)) {
          seenClusterForms.add(form);
          clusterForms.push(form);
        }
      }

      if (item.relation !== undefined) {
        pushFact(
          `l1.oewn.${item.relation.predicate}.${item.lemmaConcept}.${item.relation.target}`,
          item.relation.predicate,
          item.lemmaConcept,
          item.relation.target,
          "semantic"
        );
      }
    }

    if (clusterForms.length > 0) {
      rawLexicon.push(
        conceptLexiconEntrySchema.parse({
          id: `l1.oewn.lex.adj.${cluster.concept}`,
          concept: cluster.concept,
          surfaceForms: clusterForms,
          polarity: cluster.polarity,
          partOfSpeech: "adjective",
          layer,
          evidenceGrade: "linguistic_hypothesis",
          matchWeight: 0.9,
          ...(cluster.negatesConcepts !== undefined && cluster.negatesConcepts.length > 0
            ? { negatesConcepts: [...cluster.negatesConcepts] }
            : {}),
          source: OEWN_SOURCE,
          license: OEWN_LICENSE
        })
      );
    }
  }

  const filteredFacts = filterDomainNeutralFacts(rawFacts);
  const filteredLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: filteredFacts.kept,
    lexicon: filteredLexicon.kept,
    stats: {
      totalSynsetsLoaded: synsets.size,
      matchedSeedSynsets,
      hypernymFacts,
      semanticRelationFacts,
      lexiconEntries: filteredLexicon.kept.length,
      filteredOutFacts: filteredFacts.droppedCount,
      filteredOutLexiconEntries: filteredLexicon.droppedEntries,
      filteredOutLexiconPhrases: filteredLexicon.droppedPhrases
    }
  };
}
