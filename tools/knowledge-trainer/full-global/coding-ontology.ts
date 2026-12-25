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
  BANNED_MULTI_WORD_DOMAIN_PHRASES,
  BANNED_SINGLE_DOMAIN_WORDS,
  splitIdentifierWords
} from "../dataset-assembly/index.ts";
import { filterCyclicIsAFacts } from "./is-a-cycle-filter.ts";

export const CODING_ONTOLOGY_SOURCE = "fluxiq-coding-ontology" as const;
export const CODING_ONTOLOGY_LICENSE = "Apache-2.0" as const;

const POLYSEMOUS_STEM_WORDS: ReadonlySet<string> = new Set([
  "order", "set", "map", "field", "key", "value", "run", "branch", "tag",
  "merge", "build", "test", "charge", "cell", "base", "power", "work",
  "state", "mode", "mean", "range", "scale", "root", "log", "filter",
  "sort", "patch"
]);

/**
 * RFC 3986 URI is strictly transport- and domain-neutral (`urn:`, `file:`, `mqtt:`, `grpc:`, `ros:`),
 * whereas all other web/browser/DOM/pixel words stay strictly forbidden.
 */
const WEB_BANNED_WORDS: ReadonlySet<string> = new Set([
  ...BANNED_SINGLE_DOMAIN_WORDS.filter((word) => word !== "uri"),
  "pixel",
  "pixels",
  "screenshot",
  "screenshots",
  "tab",
  "tabs"
]);

type BinaryFactTuple = readonly [predicate: string, subject: string, object: string];

type CodingLexiconTuple = readonly [
  concept: string,
  polarity: Polarity,
  pos: LexiconPartOfSpeech,
  surfaceForms: readonly string[],
  synonyms?: readonly string[]
];

const IS_A_TAXONOMY: readonly (readonly [string, string])[] = [
  // Top-level software concepts
  ["data_structure", "software_concept"],
  ["data_type", "software_concept"],
  ["serialization_format", "software_concept"],
  ["software_operation", "software_concept"],
  ["software_failure", "software_concept"],
  ["software_stage", "software_concept"],
  ["vcs_entity", "software_concept"],
  ["cicd_entity", "software_concept"],
  ["runtime_entity", "software_concept"],

  // Data structures
  ["collection", "data_structure"],
  ["array", "collection"],
  ["linked_list", "collection"],
  ["map_structure", "collection"],
  ["hash_table", "map_structure"],
  ["set_structure", "collection"],
  ["queue", "collection"],
  ["priority_queue", "queue"],
  ["stack", "collection"],
  ["ring_buffer", "collection"],
  ["graph_structure", "data_structure"],
  ["tree_structure", "graph_structure"],
  ["binary_tree", "tree_structure"],
  ["directed_acyclic_graph", "graph_structure"],
  ["data_stream", "data_structure"],
  ["data_record", "data_structure"],
  ["tuple", "data_structure"],
  ["data_schema", "data_structure"],
  ["index_structure", "data_structure"],
  ["field_entry", "data_structure"],
  ["key_entry", "data_structure"],
  ["value_entry", "data_structure"],
  ["tree_node", "data_structure"],
  ["graph_vertex", "data_structure"],
  ["graph_edge", "data_structure"],
  ["stack_frame", "data_structure"],

  // Primitive & composite types
  ["primitive_type", "data_type"],
  ["composite_type", "data_type"],
  ["string_type", "primitive_type"],
  ["integer_type", "primitive_type"],
  ["float_type", "primitive_type"],
  ["boolean_type", "primitive_type"],
  ["null_type", "primitive_type"],
  ["byte_sequence", "primitive_type"],
  ["enum_type", "composite_type"],
  ["struct_type", "composite_type"],
  ["union_type", "composite_type"],
  ["optional_type", "composite_type"],
  ["generic_type", "composite_type"],
  ["function_type", "composite_type"],

  // Validated identifier types (linked to `format_valid`)
  ["validated_identifier", "string_type"],
  ["uuid_value", "validated_identifier"],
  ["semver_value", "validated_identifier"],
  ["iso_date_value", "validated_identifier"],
  ["mime_type_value", "validated_identifier"],
  ["uri_value", "validated_identifier"],
  ["email_value", "validated_identifier"],

  // Serialization formats
  ["text_serialization_format", "serialization_format"],
  ["binary_format", "serialization_format"],
  ["json_format", "text_serialization_format"],
  ["csv_format", "text_serialization_format"],
  ["yaml_format", "text_serialization_format"],
  ["xml_format", "text_serialization_format"],
  ["toml_format", "text_serialization_format"],

  // Software operations & idempotency classes
  ["idempotent_operation", "software_operation"],
  ["non_idempotent_operation", "software_operation"],
  ["read_operation", "idempotent_operation"],
  ["fetch_artifact", "idempotent_operation"],
  ["hash_op", "idempotent_operation"],
  ["validate_op", "idempotent_operation"],
  ["normalize_op", "idempotent_operation"],
  ["parse_op", "idempotent_operation"],
  ["serialize_op", "idempotent_operation"],
  ["encode_op", "idempotent_operation"],
  ["decode_op", "idempotent_operation"],
  ["compress_op", "idempotent_operation"],
  ["decompress_op", "idempotent_operation"],
  ["filter_op", "idempotent_operation"],
  ["map_transform", "idempotent_operation"],
  ["reduce_aggregate", "idempotent_operation"],
  ["sort_op", "idempotent_operation"],
  ["diff_op", "idempotent_operation"],
  ["lint_op", "idempotent_operation"],
  ["typecheck_op", "idempotent_operation"],
  ["compile", "idempotent_operation"],
  ["test_run", "idempotent_operation"],
  ["mutate_state_operation", "non_idempotent_operation"],
  ["deploy", "non_idempotent_operation"],
  ["rollback_deploy", "non_idempotent_operation"],
  ["commit_transaction", "non_idempotent_operation"],
  ["rollback_transaction", "non_idempotent_operation"],
  ["acquire_lock", "non_idempotent_operation"],
  ["release_lock", "non_idempotent_operation"],
  ["push_op", "non_idempotent_operation"],
  ["pop_op", "non_idempotent_operation"],
  ["enqueue_op", "non_idempotent_operation"],
  ["dequeue_op", "non_idempotent_operation"],
  ["patch_op", "non_idempotent_operation"],
  ["merge_op", "non_idempotent_operation"],
  ["split_op", "software_operation"],
  ["encrypt_op", "software_operation"],
  ["decrypt_op", "software_operation"],
  ["authenticate_op", "software_operation"],
  ["authorize_op", "software_operation"],
  ["grant_permission", "software_operation"],
  ["revoke_permission", "software_operation"],
  ["paginate_op", "software_operation"],
  ["retry_op", "software_operation"],
  ["backoff_op", "software_operation"],
  ["cache_store", "software_operation"],
  ["invalidate_cache", "software_operation"],
  ["install_dependencies", "software_operation"],
  ["package_artifact", "software_operation"],

  // Deployment stages
  ["development_stage", "software_stage"],
  ["staging_stage", "software_stage"],
  ["production_stage", "software_stage"],

  // Failures & status families
  ["syntax_error", "software_failure"],
  ["type_error", "software_failure"],
  ["parse_error", "software_failure"],
  ["schema_validation_error", "software_failure"],
  ["runtime_error", "software_failure"],
  ["null_reference_error", "runtime_error"],
  ["out_of_bounds_error", "runtime_error"],
  ["auth_error", "software_failure"],
  ["permission_denied_error", "software_failure"],
  ["rate_limit_error", "software_failure"],
  ["timeout_error", "software_failure"],
  ["conflict_error", "software_failure"],
  ["deadlock_error", "software_failure"],
  ["resource_exhausted_error", "software_failure"],
  ["dependency_missing_error", "software_failure"],
  ["merge_conflict", "conflict_error"],

  // VCS, CI/CD & neutral runtime entities
  ["repository", "vcs_entity"],
  ["vcs_branch", "vcs_entity"],
  ["commit_ref", "vcs_entity"],
  ["tag_ref", "vcs_entity"],
  ["change_request", "vcs_entity"],
  ["ci_pipeline", "cicd_entity"],
  ["build_job", "cicd_entity"],
  ["test_suite", "cicd_entity"],
  ["test_case", "cicd_entity"],
  ["build_artifact", "cicd_entity"],
  ["release_package", "cicd_entity"],
  ["version_tag", "cicd_entity"],
  ["valid_credential", "runtime_entity"],
  ["expired_credential", "runtime_entity"],
  ["valid_session", "runtime_entity"],
  ["throttled_state", "runtime_entity"],
  ["exclusive_write", "runtime_entity"],
  ["service_endpoint", "runtime_entity"],
  ["payload_message", "runtime_entity"],
  ["client_process", "runtime_entity"],
  ["server_process", "runtime_entity"]
];

const MUTUALLY_DISJOINT_GROUPS: readonly (readonly string[])[] = [
  ["string_type", "integer_type", "float_type", "boolean_type", "null_type", "byte_sequence"],
  ["primitive_type", "composite_type"],
  ["text_serialization_format", "binary_format"],
  ["idempotent_operation", "non_idempotent_operation"],
  ["valid_credential", "expired_credential"],
  ["development_stage", "staging_stage", "production_stage"]
];

const FORMAT_KIND_LINKS: readonly (readonly [concept: string, formatKind: string])[] = [
  ["uuid_value", "uuid"],
  ["semver_value", "semver"],
  ["iso_date_value", "iso_date"],
  ["mime_type_value", "mime"],
  ["uri_value", "uri"],
  ["email_value", "email"],
  ["json_format", "json"]
];

const RELATIONAL_FACTS: readonly BinaryFactTuple[] = [
  // Data structure & VCS/CI/CD mereology (part_of)
  ["part_of", "field_entry", "data_record"],
  ["part_of", "key_entry", "map_structure"],
  ["part_of", "value_entry", "map_structure"],
  ["part_of", "tree_node", "tree_structure"],
  ["part_of", "graph_vertex", "graph_structure"],
  ["part_of", "graph_edge", "graph_structure"],
  ["part_of", "stack_frame", "stack"],
  ["part_of", "commit_ref", "vcs_branch"],
  ["part_of", "vcs_branch", "repository"],
  ["part_of", "tag_ref", "repository"],
  ["part_of", "test_case", "test_suite"],
  ["part_of", "test_suite", "build_job"],
  ["part_of", "build_job", "ci_pipeline"],
  ["part_of", "build_artifact", "release_package"],

  // Operation duals (opposite_of)
  ["opposite_of", "push_op", "pop_op"],
  ["opposite_of", "enqueue_op", "dequeue_op"],
  ["opposite_of", "parse_op", "serialize_op"],
  ["opposite_of", "encode_op", "decode_op"],
  ["opposite_of", "compress_op", "decompress_op"],
  ["opposite_of", "encrypt_op", "decrypt_op"],
  ["opposite_of", "merge_op", "split_op"],
  ["opposite_of", "acquire_lock", "release_lock"],
  ["opposite_of", "commit_transaction", "rollback_transaction"],
  ["opposite_of", "cache_store", "invalidate_cache"],
  ["opposite_of", "grant_permission", "revoke_permission"],
  ["opposite_of", "deploy", "rollback_deploy"],

  // Build / release / auth prerequisite & enablement chains
  ["requires", "deploy", "test_run"],
  ["requires", "test_run", "compile"],
  ["requires", "compile", "install_dependencies"],
  ["requires", "package_artifact", "compile"],
  ["requires", "deploy", "package_artifact"],
  ["requires", "authenticate_op", "valid_credential"],
  ["requires", "authorize_op", "valid_session"],
  ["enables", "authenticate_op", "authorize_op"],
  ["enables", "lint_op", "compile"],
  ["enables", "typecheck_op", "compile"],
  ["enables", "acquire_lock", "exclusive_write"],

  // Stage & pipeline ordering (precedes)
  ["precedes", "development_stage", "staging_stage"],
  ["precedes", "staging_stage", "production_stage"],
  ["precedes", "install_dependencies", "compile"],
  ["precedes", "compile", "test_run"],
  ["precedes", "test_run", "deploy"],

  // Failure inhibition & causal axioms (prevents / causes)
  ["prevents", "syntax_error", "compile"],
  ["prevents", "type_error", "compile"],
  ["prevents", "dependency_missing_error", "compile"],
  ["prevents", "merge_conflict", "merge_op"],
  ["prevents", "deadlock_error", "commit_transaction"],
  ["prevents", "permission_denied_error", "authorize_op"],
  ["prevents", "revoke_permission", "authorize_op"],
  ["prevents", "parse_error", "parse_op"],
  ["prevents", "schema_validation_error", "validate_op"],
  ["causes", "expired_credential", "auth_error"],
  ["causes", "rate_limit_error", "throttled_state"],
  ["causes", "resource_exhausted_error", "runtime_error"]
];

const CODING_LEXICON_SPECS: readonly CodingLexiconTuple[] = [
  // Data structures
  ["array", "neutral", "noun", ["array", "indexed array"]],
  ["linked_list", "neutral", "phrase", ["linked list", "singly linked list"]],
  ["map_structure", "neutral", "phrase", ["hash map", "dictionary map", "key value map", "map"]],
  ["hash_table", "neutral", "phrase", ["hash table", "lookup table"]],
  ["set_structure", "neutral", "phrase", ["hash set", "unique set"]],
  ["tree_structure", "neutral", "phrase", ["tree structure", "hierarchy tree"]],
  ["binary_tree", "neutral", "phrase", ["binary tree", "search tree"]],
  ["graph_structure", "neutral", "phrase", ["graph structure", "directed graph"]],
  ["directed_acyclic_graph", "neutral", "phrase", ["directed acyclic graph", "dag"]],
  ["queue", "neutral", "noun", ["queue", "fifo queue"]],
  ["priority_queue", "neutral", "phrase", ["priority queue", "min heap"]],
  ["stack", "neutral", "noun", ["stack", "lifo stack"]],
  ["ring_buffer", "neutral", "phrase", ["ring buffer", "circular buffer"]],
  ["data_stream", "neutral", "phrase", ["data stream", "byte stream"]],
  ["data_record", "neutral", "phrase", ["data record", "structured record"]],
  ["tuple", "neutral", "noun", ["tuple", "ordered tuple"]],
  ["data_schema", "neutral", "phrase", ["data schema", "record schema"]],
  ["index_structure", "neutral", "phrase", ["search index", "inverted index"]],
  ["field_entry", "neutral", "phrase", ["record field", "struct field", "field"]],
  ["key_entry", "neutral", "phrase", ["map key", "lookup key", "key"]],
  ["value_entry", "neutral", "phrase", ["map value", "entry value", "value"]],

  // Types & formats
  ["string_type", "neutral", "phrase", ["string type", "character string"]],
  ["integer_type", "neutral", "phrase", ["integer type", "int value"]],
  ["float_type", "neutral", "phrase", ["float type", "floating point"]],
  ["boolean_type", "neutral", "phrase", ["boolean type", "bool flag"]],
  ["null_type", "neutral", "phrase", ["null type", "null value"]],
  ["byte_sequence", "neutral", "phrase", ["byte sequence", "byte array", "raw bytes"]],
  ["enum_type", "neutral", "phrase", ["enum type", "enumeration"]],
  ["struct_type", "neutral", "phrase", ["struct type", "composite struct"]],
  ["union_type", "neutral", "phrase", ["union type", "tagged union"]],
  ["json_format", "neutral", "noun", ["json", "json payload", "json document"]],
  ["csv_format", "neutral", "noun", ["csv", "comma separated values"]],
  ["yaml_format", "neutral", "noun", ["yaml", "yaml document"]],
  ["xml_format", "neutral", "noun", ["xml", "xml document"]],
  ["toml_format", "neutral", "noun", ["toml", "toml config"]],
  ["binary_format", "neutral", "phrase", ["binary format", "binary encoding"]],
  ["uuid_value", "neutral", "noun", ["uuid", "universally unique identifier"]],
  ["semver_value", "neutral", "phrase", ["semver", "semantic version"]],
  ["iso_date_value", "neutral", "phrase", ["iso date", "iso 8601 date"]],
  ["mime_type_value", "neutral", "phrase", ["mime type", "media type"]],
  ["uri_value", "neutral", "phrase", ["resource uri", "uniform resource identifier", "uri"]],
  ["email_value", "neutral", "phrase", ["email address", "electronic mail address"]],

  // Operations
  ["parse_op", "neutral", "verb", ["parse", "parse input"]],
  ["serialize_op", "neutral", "verb", ["serialize", "stringify"]],
  ["encode_op", "neutral", "verb", ["encode", "base64 encode"]],
  ["decode_op", "neutral", "verb", ["decode", "base64 decode"]],
  ["compress_op", "neutral", "verb", ["compress", "gzip compress"]],
  ["decompress_op", "neutral", "verb", ["decompress", "unzip"]],
  ["encrypt_op", "neutral", "verb", ["encrypt", "cipher encrypt"]],
  ["decrypt_op", "neutral", "verb", ["decrypt", "cipher decrypt"]],
  ["filter_op", "neutral", "phrase", ["filter operation", "filter collection", "filter"]],
  ["map_transform", "neutral", "phrase", ["map transform", "transform items"]],
  ["reduce_aggregate", "neutral", "phrase", ["reduce aggregate", "fold collection"]],
  ["sort_op", "neutral", "phrase", ["sort operation", "sort collection", "sort"]],
  ["merge_op", "neutral", "phrase", ["merge changes", "merge branches", "merge"]],
  ["split_op", "neutral", "verb", ["split", "partition data"]],
  ["diff_op", "neutral", "noun", ["diff", "compare diff"]],
  ["patch_op", "neutral", "phrase", ["apply patch", "code patch", "patch"]],
  ["hash_op", "neutral", "phrase", ["compute hash", "digest hash"]],
  ["validate_op", "neutral", "verb", ["validate", "schema check"]],
  ["normalize_op", "neutral", "verb", ["normalize", "canonicalize"]],
  ["acquire_lock", "neutral", "phrase", ["acquire lock", "mutex lock"]],
  ["release_lock", "neutral", "phrase", ["release lock", "unlock mutex"]],
  ["commit_transaction", "positive", "phrase", ["commit transaction", "tx commit"]],
  ["rollback_transaction", "negative", "phrase", ["rollback transaction", "tx rollback"]],
  ["cache_store", "neutral", "phrase", ["cache store", "write cache"]],
  ["invalidate_cache", "neutral", "phrase", ["invalidate cache", "evict cache"]],
  ["install_dependencies", "neutral", "phrase", ["install dependencies", "restore packages"]],
  ["lint_op", "neutral", "phrase", ["run linter", "static lint"]],
  ["typecheck_op", "neutral", "noun", ["typecheck", "type check"]],
  ["compile", "neutral", "verb", ["compile", "compile source", "build"]],
  ["test_run", "neutral", "phrase", ["test run", "run tests", "execute suite", "test"]],
  ["package_artifact", "neutral", "phrase", ["package artifact", "bundle release"]],
  ["deploy", "neutral", "verb", ["deploy", "deploy release", "ship release"]],
  ["rollback_deploy", "negative", "phrase", ["rollback deploy", "revert release"]],
  ["fetch_artifact", "neutral", "phrase", ["fetch artifact", "download artifact"]],
  ["idempotent_operation", "positive", "phrase", ["idempotent operation", "safe to retry"]],
  ["non_idempotent_operation", "negative", "phrase", ["non idempotent operation", "unsafe to retry"]],

  // Failures
  ["syntax_error", "negative", "phrase", ["syntax error", "unexpected token"]],
  ["type_error", "negative", "phrase", ["type error", "type mismatch"]],
  ["parse_error", "negative", "phrase", ["parse error", "malformed syntax"]],
  ["schema_validation_error", "negative", "phrase", ["schema validation error", "invalid schema"]],
  ["runtime_error", "negative", "phrase", ["runtime error", "unhandled exception"]],
  ["null_reference_error", "negative", "phrase", ["null reference error", "null pointer"]],
  ["out_of_bounds_error", "negative", "phrase", ["out of bounds error", "index out of range"]],
  ["auth_error", "negative", "phrase", ["authentication error", "auth failure"]],
  ["permission_denied_error", "negative", "phrase", ["permission denied error", "authorization failure"]],
  ["rate_limit_error", "negative", "phrase", ["rate limit", "rate limit error", "too many requests"]],
  ["timeout_error", "negative", "phrase", ["timeout error", "request timeout", "deadline exceeded"]],
  ["conflict_error", "negative", "phrase", ["conflict error", "version conflict"]],
  ["deadlock_error", "negative", "phrase", ["deadlock error", "lock deadlock"]],
  ["resource_exhausted_error", "negative", "phrase", ["resource exhausted", "out of memory"]],
  ["dependency_missing_error", "negative", "phrase", ["missing dependency", "module not found"]],
  ["merge_conflict", "negative", "phrase", ["merge conflict", "conflicting changes"]],

  // VCS & CI/CD
  ["repository", "neutral", "noun", ["repository", "source repo"]],
  ["vcs_branch", "neutral", "phrase", ["vcs branch", "feature branch", "branch"]],
  ["commit_ref", "neutral", "phrase", ["commit hash", "commit reference"]],
  ["tag_ref", "neutral", "phrase", ["release tag", "version ref", "tag"]],
  ["change_request", "neutral", "phrase", ["change request", "merge request"]],
  ["ci_pipeline", "neutral", "phrase", ["ci pipeline", "build pipeline"]],
  ["build_job", "neutral", "phrase", ["build job", "pipeline job"]],
  ["test_suite", "neutral", "phrase", ["test suite", "automated tests"]],
  ["build_artifact", "neutral", "phrase", ["build artifact", "compiled binary"]],
  ["release_package", "neutral", "phrase", ["release package", "versioned release"]],
  ["service_endpoint", "neutral", "phrase", ["service endpoint", "rpc endpoint"]],
  ["payload_message", "neutral", "phrase", ["payload message", "request payload"]]
];

export type CodingOntologyOptions = {
  readonly layer?: KnowledgeLayer;
};

export type CodingOntologyStats = {
  readonly conceptCount: number;
  readonly factCount: number;
  readonly disjointFacts: number;
  readonly formatKindFacts: number;
  readonly lexiconEntries: number;
};

export type CodingOntologyResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: CodingOntologyStats;
};

function isNeutralCodingText(text: string): boolean {
  const words = splitIdentifierWords(text);
  for (const word of words) {
    if (WEB_BANNED_WORDS.has(word)) return false;
  }
  for (const phrase of BANNED_MULTI_WORD_DOMAIN_PHRASES) {
    for (let start = 0; start + phrase.length <= words.length; start += 1) {
      let matched = true;
      for (let offset = 0; offset < phrase.length; offset += 1) {
        if (words[start + offset] !== phrase[offset]) {
          matched = false;
          break;
        }
      }
      if (matched) return false;
    }
  }
  return true;
}

function isNeutralCodingFact(fact: KnowledgeFact): boolean {
  if (!isNeutralCodingText(fact.id) || !isNeutralCodingText(fact.predicate)) return false;
  for (const arg of fact.args) {
    if (arg.kind === "literal" && typeof arg.value === "string" && !isNeutralCodingText(arg.value)) {
      return false;
    }
  }
  return true;
}

function hasPolysemousSingleWord(forms: readonly string[]): boolean {
  return forms.some((form) => POLYSEMOUS_STEM_WORDS.has(form.trim().toLowerCase()));
}

function stripSingleCharForms(forms: readonly string[]): readonly string[] {
  return forms.filter((form) => form.trim().length >= 2);
}

/**
 * Deterministically builds the strictly permissive (`Apache-2.0`) domain-neutral L1
 * Coding & Software ontology covering data structures, primitive types, serialization &
 * `validated_by_format_kind` links, operations/prerequisites, failure/idempotency axioms,
 * and VCS/CI-CD mereology with zero web/browser/DOM/pixel vocabulary.
 */
export function buildCodingOntology(options: CodingOntologyOptions = {}): CodingOntologyResult {
  const layer = options.layer ?? "l1_global";
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactIds = new Set<string>();
  const concepts = new Set<string>();

  const pushFact = (id: string, predicate: string, subject: string, object: string): void => {
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    concepts.add(subject);
    concepts.add(object);
    const fact = knowledgeFactSchema.parse({
      id,
      predicate,
      args: [
        { kind: "literal", value: subject },
        { kind: "literal", value: object }
      ],
      layer,
      evidenceGrade: "promoted",
      source: CODING_ONTOLOGY_SOURCE,
      license: CODING_ONTOLOGY_LICENSE
    });
    if (isNeutralCodingFact(fact)) {
      rawFacts.push(fact);
    }
  };

  for (const [child, parent] of IS_A_TAXONOMY) {
    pushFact(`l1.coding.is_a.${child}.${parent}`, "is_a", child, parent);
  }

  let disjointFacts = 0;
  for (const group of MUTUALLY_DISJOINT_GROUPS) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i];
        const right = group[j];
        if (left === undefined || right === undefined) continue;
        pushFact(`l1.coding.disjoint_with.${left}.${right}`, "disjoint_with", left, right);
        disjointFacts += 1;
      }
    }
  }

  let formatKindFacts = 0;
  for (const [concept, formatKind] of FORMAT_KIND_LINKS) {
    pushFact(`l1.coding.validated_by_format_kind.${concept}.${formatKind}`, "validated_by_format_kind", concept, formatKind);
    formatKindFacts += 1;
  }

  for (const [predicate, subject, object] of RELATIONAL_FACTS) {
    pushFact(`l1.coding.${predicate}.${subject}.${object}`, predicate, subject, object);
  }

  for (const [concept, polarity, partOfSpeech, surfaceForms, synonyms] of CODING_LEXICON_SPECS) {
    if (!isNeutralCodingText(concept)) continue;
    const cleanSurfaceForms = stripSingleCharForms(surfaceForms).filter(isNeutralCodingText);
    const cleanSynonyms = synonyms !== undefined ? stripSingleCharForms(synonyms).filter(isNeutralCodingText) : [];
    if (cleanSurfaceForms.length === 0) continue;
    const allForms = [...cleanSurfaceForms, ...cleanSynonyms];
    const matchWeight = hasPolysemousSingleWord(allForms) ? 0.75 : 0.95;

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.coding.lex.${concept}`,
        concept,
        surfaceForms: [...cleanSurfaceForms],
        polarity,
        partOfSpeech,
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight,
        ...(cleanSynonyms.length > 0 ? { synonyms: [...cleanSynonyms] } : {}),
        source: CODING_ONTOLOGY_SOURCE,
        license: CODING_ONTOLOGY_LICENSE
      })
    );
  }

  const acyclicFacts = filterCyclicIsAFacts(rawFacts);

  return {
    facts: acyclicFacts.keptFacts,
    lexicon: rawLexicon,
    stats: {
      conceptCount: concepts.size,
      factCount: acyclicFacts.keptFacts.length,
      disjointFacts,
      formatKindFacts,
      lexiconEntries: rawLexicon.length
    }
  };
}
