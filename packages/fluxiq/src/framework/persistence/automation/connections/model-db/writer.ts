import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  createFxkmBuilder,
  openFxkmLayeredStore,
  type FxkmFactInput,
  type FxkmLexiconInput,
  type NativeFxkmStore
} from "@fluxiq/fxkm";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import {
  encodeFactForFxkm,
  encodeLexiconForFxkm,
  encodeRuleForFxkm,
  resolveWorkspaceDirPath
} from "./codec.ts";
import type {
  ModelDbMeta,
  ModelDbWriter,
  OpenModelDbWriterOptions,
  WriteKnowledgePackToModelDbInput
} from "./types.ts";

/**
 * Bulk-writes a complete `KnowledgePack` into a single 4 KB-aligned immutable `.fxkm` file
 * via `@fluxiq/fxkm`'s streaming Rust builder (zero SQLite, zero JS `Map` cliffs).
 */
export async function writeKnowledgePackToModelDb(
  input: WriteKnowledgePackToModelDbInput
): Promise<ModelDbMeta> {
  const { pack, filePath } = input;
  const outDir = path.dirname(path.resolve(filePath));
  mkdirSync(outDir, { recursive: true });

  const builder = createFxkmBuilder({
    layer: pack.layer,
    withTrigram: input.withTrigram ?? true,
    withProvenance: input.withProvenance ?? true,
    cyclesQuarantined: input.cyclesQuarantined ?? false,
    ...(input.scratchDir !== undefined ? { scratchDir: input.scratchDir } : {})
  });

  for (const fact of pack.facts) {
    builder.pushFact(encodeFactForFxkm(fact));
  }
  for (const entry of pack.lexicon) {
    builder.pushLexicon(encodeLexiconForFxkm(entry));
  }
  for (const rule of pack.rules) {
    builder.pushRule(encodeRuleForFxkm(rule));
  }

  const built = builder.finish(path.resolve(filePath));

  return {
    filePath,
    formatVersion: 1,
    packId: pack.id,
    version: pack.version,
    name: pack.name,
    layer: pack.layer,
    digest: built.digestHex,
    ...(pack.environmentId !== undefined ? { environmentId: pack.environmentId } : {}),
    ...(pack.description !== undefined ? { description: pack.description } : {}),
    ...(pack.license !== undefined ? { license: pack.license } : {}),
    factCount: built.factCount,
    lexiconCount: built.lexCount,
    ruleCount: built.ruleCount,
    symbolCount: built.symCount,
    fileSizeBytes: built.fileSize
  };
}

/**
 * Opens an incremental L2.5 WAL writer backed by `@fluxiq/fxkm` with semantic-key
 * deduplication, explicit tombstones, O(1) counters, and Windows-safe compaction.
 */
export async function openModelDbWriter(
  filePath: string,
  _options: OpenModelDbWriterOptions = {}
): Promise<ModelDbWriter> {
  const resolved = path.resolve(filePath);
  const workspaceDir = resolveWorkspaceDirPath(resolved);
  mkdirSync(workspaceDir, { recursive: true });

  const baseIsFile = existsSync(resolved) && statSync(resolved).isFile();
  const store: NativeFxkmStore = openFxkmLayeredStore({
    ...(baseIsFile ? { l2Paths: [resolved] } : {}),
    workspaceDir
  });

  const factsById = new Map<string, FxkmFactInput>();
  const lexiconById = new Map<string, FxkmLexiconInput>();
  const ruleKeyById = new Map<string, string>();
  const metaEntries = new Map<string, string>();

  async function upsertFact(fact: KnowledgeFact): Promise<void> {
    const encoded = encodeFactForFxkm(fact);
    const res = store.upsertFact(encoded);
    factsById.set(fact.id, encoded);
    factsById.set(res.id, encoded);
  }

  async function upsertLexicon(entry: ConceptLexiconEntry): Promise<void> {
    const encoded = encodeLexiconForFxkm(entry);
    const res = store.upsertLexicon(encoded);
    lexiconById.set(entry.id, encoded);
    lexiconById.set(res.id, encoded);
  }

  async function upsertRule(rule: ConnectionRule): Promise<void> {
    const encoded = encodeRuleForFxkm(rule);
    const res = store.upsertRule(encoded);
    ruleKeyById.set(rule.id, encoded.ruleId);
    ruleKeyById.set(res.id, encoded.ruleId);
  }

  async function deleteFact(id: string): Promise<boolean> {
    const known = factsById.get(id);
    if (known !== undefined) {
      store.tombstoneFact(known.predicate, known.arg0, known.arg1, known.extrasJson);
      factsById.delete(id);
      return true;
    }
    const detail = store.getItemDetail(id);
    if (detail !== null && detail.kind === "fact") {
      const parsed = JSON.parse(detail.payloadJson) as {
        predicate: string;
        arg0: string;
        arg1?: string | null;
        extrasJson?: string | null;
      };
      store.tombstoneFact(
        parsed.predicate,
        parsed.arg0,
        parsed.arg1 ?? undefined,
        parsed.extrasJson ?? undefined
      );
      return true;
    }
    return false;
  }

  async function deleteLexicon(id: string): Promise<boolean> {
    const known = lexiconById.get(id);
    if (known !== undefined) {
      const primary = known.surfaceForms[0] ?? "";
      store.tombstoneLexicon(known.concept, primary, known.polarity);
      lexiconById.delete(id);
      return true;
    }
    const detail = store.getItemDetail(id);
    if (detail !== null && detail.kind === "lexicon") {
      const parsed = JSON.parse(detail.payloadJson) as {
        concept: string;
        surfaceForms: string[];
        polarity: "positive" | "negative" | "neutral";
      };
      store.tombstoneLexicon(parsed.concept, parsed.surfaceForms[0] ?? "", parsed.polarity);
      return true;
    }
    return false;
  }

  async function deleteRule(id: string): Promise<boolean> {
    const ruleId = ruleKeyById.get(id) ?? id;
    store.tombstoneRule(ruleId);
    ruleKeyById.delete(id);
    return true;
  }

  async function compact(): Promise<string> {
    return store.compactL25();
  }

  async function setMeta(entries: Readonly<Record<string, string>>): Promise<void> {
    for (const [key, value] of Object.entries(entries)) {
      metaEntries.set(key, value);
    }
  }

  async function close(): Promise<void> {
    store.close();
  }

  return {
    upsertFact,
    upsertLexicon,
    upsertRule,
    deleteFact,
    deleteLexicon,
    deleteRule,
    compact,
    setMeta,
    close
  };
}
