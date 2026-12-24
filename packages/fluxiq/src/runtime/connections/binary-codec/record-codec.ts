import type {
  ConceptLexiconEntry,
  ConnectionRule,
  FactTerm,
  KnowledgeFact
} from "@fluxiq/contracts/connections";
import { BinaryBufferReader } from "./buffer-reader.ts";
import { BinaryBufferWriter } from "./buffer-writer.ts";
import {
  decodeEvidenceGradeCode,
  decodeKnowledgeLayerCode,
  decodePartOfSpeechCode,
  decodePolarityCode,
  encodeEvidenceGradeCode,
  encodeKnowledgeLayerCode,
  encodePartOfSpeechCode,
  encodePolarityCode
} from "./enum-codes.ts";
import { readRuleBody, writeRuleBody } from "./rule-body.ts";
import {
  createSymbolInterner,
  createSymbolTable,
  type BinarySymbolInterner,
  type BinarySymbolTable
} from "./symbol-interner.ts";

const RECORD_KIND_FACT = 1;
const RECORD_KIND_LEXICON = 2;
const RECORD_KIND_RULE = 3;

const SYMBOL_MODE_EXTERNAL = 0;
const SYMBOL_MODE_LOCAL = 1;

const FACT_FLAG_SOURCE = 1 << 0;
const FACT_FLAG_LICENSE = 1 << 1;
const FACT_FLAG_METADATA = 1 << 2;

const LEXICON_FLAG_POS = 1 << 0;
const LEXICON_FLAG_MATCH_WEIGHT = 1 << 1;
const LEXICON_FLAG_NEGATES = 1 << 2;
const LEXICON_FLAG_SYNONYMS = 1 << 3;
const LEXICON_FLAG_SOURCE = 1 << 4;
const LEXICON_FLAG_LICENSE = 1 << 5;

function writeLocalSymbolTable(writer: BinaryBufferWriter, symbols: readonly string[]): void {
  writer.writeVarUint(symbols.length);
  for (const symbol of symbols) {
    writer.writeString(symbol);
  }
}

function readLocalSymbolTable(reader: BinaryBufferReader): BinarySymbolTable {
  const count = reader.readVarUint();
  const symbols: string[] = [];
  for (let index = 0; index < count; index += 1) {
    symbols.push(reader.readString());
  }
  return createSymbolTable(symbols);
}

function wrapRecordPayload(
  recordKind: number,
  interner: BinarySymbolInterner | undefined,
  writeBody: (writer: BinaryBufferWriter, activeInterner: BinarySymbolInterner) => void
): Uint8Array {
  if (interner !== undefined) {
    const writer = new BinaryBufferWriter();
    writer.writeByte((recordKind << 4) | SYMBOL_MODE_EXTERNAL);
    writeBody(writer, interner);
    return writer.toUint8Array();
  }
  const localInterner = createSymbolInterner();
  const bodyWriter = new BinaryBufferWriter();
  writeBody(bodyWriter, localInterner);

  const envelope = new BinaryBufferWriter();
  envelope.writeByte((recordKind << 4) | SYMBOL_MODE_LOCAL);
  writeLocalSymbolTable(envelope, localInterner.symbols());
  envelope.writeBytes(bodyWriter.toUint8Array());
  return envelope.toUint8Array();
}

function unwrapRecordPayload<T>(
  bytes: Uint8Array,
  expectedKind: number,
  externalTable: BinarySymbolTable | undefined,
  readBody: (reader: BinaryBufferReader, activeTable: BinarySymbolTable) => T
): T {
  const reader = new BinaryBufferReader(bytes);
  const header = reader.readByte();
  const actualKind = header >> 4;
  const mode = header & 0x0f;
  if (actualKind !== expectedKind) {
    throw new Error(
      `binary_codec.record_kind_mismatch:expected=${String(expectedKind)},actual=${String(actualKind)}`
    );
  }
  let activeTable: BinarySymbolTable;
  if (mode === SYMBOL_MODE_LOCAL) {
    activeTable = readLocalSymbolTable(reader);
  } else if (mode === SYMBOL_MODE_EXTERNAL) {
    if (externalTable === undefined) {
      throw new Error("binary_codec.missing_external_symbol_table");
    }
    activeTable = externalTable;
  } else {
    throw new Error(`binary_codec.invalid_symbol_mode:${String(mode)}`);
  }
  const result = readBody(reader, activeTable);
  if (reader.remaining !== 0) {
    throw new Error(`binary_codec.trailing_bytes:${String(reader.remaining)}`);
  }
  return result;
}

/** Encodes a `KnowledgeFact` body directly into an open `BinaryBufferWriter`. */
export function writeFactBody(
  writer: BinaryBufferWriter,
  fact: KnowledgeFact,
  interner?: BinarySymbolInterner
): void {
  let flags = 0;
  if (fact.source !== undefined) flags |= FACT_FLAG_SOURCE;
  if (fact.license !== undefined) flags |= FACT_FLAG_LICENSE;
  if (fact.metadata !== undefined) flags |= FACT_FLAG_METADATA;
  writer.writeByte(flags);
  writer.writeSymbol(fact.id, interner);
  writer.writeSymbol(fact.predicate, interner);
  writer.writeVarUint(fact.args.length);
  for (const arg of fact.args) {
    writer.writeFactTerm(arg, interner);
  }
  writer.writeByte(encodeKnowledgeLayerCode(fact.layer));
  writer.writeByte(encodeEvidenceGradeCode(fact.evidenceGrade));
  if (fact.source !== undefined) writer.writeSymbol(fact.source, interner);
  if (fact.license !== undefined) writer.writeSymbol(fact.license, interner);
  if (fact.metadata !== undefined) writer.writeJsonObject(fact.metadata, interner);
}

/** Decodes a `KnowledgeFact` body directly from an open `BinaryBufferReader`. */
export function readFactBody(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): KnowledgeFact {
  const flags = reader.readByte();
  const id = reader.readSymbol(table);
  const predicate = reader.readSymbol(table);
  const argCount = reader.readVarUint();
  const args: FactTerm[] = [];
  for (let index = 0; index < argCount; index += 1) {
    args.push(reader.readFactTerm(table));
  }
  const layer = decodeKnowledgeLayerCode(reader.readByte());
  const evidenceGrade = decodeEvidenceGradeCode(reader.readByte());
  const source = (flags & FACT_FLAG_SOURCE) !== 0 ? reader.readSymbol(table) : undefined;
  const license = (flags & FACT_FLAG_LICENSE) !== 0 ? reader.readSymbol(table) : undefined;
  const metadata = (flags & FACT_FLAG_METADATA) !== 0 ? reader.readJsonObject(table) : undefined;
  return {
    id,
    predicate,
    args,
    layer,
    evidenceGrade,
    ...(source !== undefined ? { source } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(metadata !== undefined ? { metadata } : {})
  };
}

/** Encodes a `ConceptLexiconEntry` body directly into an open `BinaryBufferWriter`. */
export function writeLexiconBody(
  writer: BinaryBufferWriter,
  entry: ConceptLexiconEntry,
  interner?: BinarySymbolInterner
): void {
  let flags = 0;
  if (entry.partOfSpeech !== undefined) flags |= LEXICON_FLAG_POS;
  if (entry.matchWeight !== undefined) flags |= LEXICON_FLAG_MATCH_WEIGHT;
  if (entry.negatesConcepts !== undefined) flags |= LEXICON_FLAG_NEGATES;
  if (entry.synonyms !== undefined) flags |= LEXICON_FLAG_SYNONYMS;
  if (entry.source !== undefined) flags |= LEXICON_FLAG_SOURCE;
  if (entry.license !== undefined) flags |= LEXICON_FLAG_LICENSE;
  writer.writeByte(flags);
  writer.writeSymbol(entry.id, interner);
  writer.writeSymbol(entry.concept, interner);
  writer.writeSymbolArray(entry.surfaceForms, interner);
  writer.writeByte(encodePolarityCode(entry.polarity));
  if (entry.partOfSpeech !== undefined) {
    writer.writeByte(encodePartOfSpeechCode(entry.partOfSpeech));
  }
  writer.writeByte(encodeKnowledgeLayerCode(entry.layer));
  writer.writeByte(encodeEvidenceGradeCode(entry.evidenceGrade));
  if (entry.matchWeight !== undefined) writer.writeFloat64(entry.matchWeight);
  if (entry.negatesConcepts !== undefined) writer.writeSymbolArray(entry.negatesConcepts, interner);
  if (entry.synonyms !== undefined) writer.writeSymbolArray(entry.synonyms, interner);
  if (entry.source !== undefined) writer.writeSymbol(entry.source, interner);
  if (entry.license !== undefined) writer.writeSymbol(entry.license, interner);
}

/** Decodes a `ConceptLexiconEntry` body directly from an open `BinaryBufferReader`. */
export function readLexiconBody(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): ConceptLexiconEntry {
  const flags = reader.readByte();
  const id = reader.readSymbol(table);
  const concept = reader.readSymbol(table);
  const surfaceForms = reader.readSymbolArray(table);
  const polarity = decodePolarityCode(reader.readByte());
  const partOfSpeech =
    (flags & LEXICON_FLAG_POS) !== 0 ? decodePartOfSpeechCode(reader.readByte()) : undefined;
  const layer = decodeKnowledgeLayerCode(reader.readByte());
  const evidenceGrade = decodeEvidenceGradeCode(reader.readByte());
  const matchWeight = (flags & LEXICON_FLAG_MATCH_WEIGHT) !== 0 ? reader.readFloat64() : undefined;
  const negatesConcepts =
    (flags & LEXICON_FLAG_NEGATES) !== 0 ? reader.readSymbolArray(table) : undefined;
  const synonyms =
    (flags & LEXICON_FLAG_SYNONYMS) !== 0 ? reader.readSymbolArray(table) : undefined;
  const source = (flags & LEXICON_FLAG_SOURCE) !== 0 ? reader.readSymbol(table) : undefined;
  const license = (flags & LEXICON_FLAG_LICENSE) !== 0 ? reader.readSymbol(table) : undefined;
  return {
    id,
    concept,
    surfaceForms,
    polarity,
    ...(partOfSpeech !== undefined ? { partOfSpeech } : {}),
    layer,
    evidenceGrade,
    ...(matchWeight !== undefined ? { matchWeight } : {}),
    ...(negatesConcepts !== undefined ? { negatesConcepts } : {}),
    ...(synonyms !== undefined ? { synonyms } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(license !== undefined ? { license } : {})
  };
}

/** Encodes a `KnowledgeFact` into a compact binary payload using an external or local symbol table. */
export function encodeFactBinary(
  fact: KnowledgeFact,
  interner?: BinarySymbolInterner
): Uint8Array {
  return wrapRecordPayload(RECORD_KIND_FACT, interner, (writer, active) => {
    writeFactBody(writer, fact, active);
  });
}

/** Decodes a compact binary `KnowledgeFact` payload. */
export function decodeFactBinary(
  bytes: Uint8Array,
  symbolTable?: BinarySymbolTable
): KnowledgeFact {
  return unwrapRecordPayload(bytes, RECORD_KIND_FACT, symbolTable, (reader, active) =>
    readFactBody(reader, active)
  );
}

/** Encodes a `ConceptLexiconEntry` into a compact binary payload using an external or local symbol table. */
export function encodeLexiconBinary(
  entry: ConceptLexiconEntry,
  interner?: BinarySymbolInterner
): Uint8Array {
  return wrapRecordPayload(RECORD_KIND_LEXICON, interner, (writer, active) => {
    writeLexiconBody(writer, entry, active);
  });
}

/** Decodes a compact binary `ConceptLexiconEntry` payload. */
export function decodeLexiconBinary(
  bytes: Uint8Array,
  symbolTable?: BinarySymbolTable
): ConceptLexiconEntry {
  return unwrapRecordPayload(bytes, RECORD_KIND_LEXICON, symbolTable, (reader, active) =>
    readLexiconBody(reader, active)
  );
}

/** Encodes a `ConnectionRule` into a compact binary payload using an external or local symbol table. */
export function encodeRuleBinary(
  rule: ConnectionRule,
  interner?: BinarySymbolInterner
): Uint8Array {
  return wrapRecordPayload(RECORD_KIND_RULE, interner, (writer, active) => {
    writeRuleBody(writer, rule, active);
  });
}

/** Decodes a compact binary `ConnectionRule` payload. */
export function decodeRuleBinary(
  bytes: Uint8Array,
  symbolTable?: BinarySymbolTable
): ConnectionRule {
  return unwrapRecordPayload(bytes, RECORD_KIND_RULE, symbolTable, (reader, active) =>
    readRuleBody(reader, active)
  );
}
