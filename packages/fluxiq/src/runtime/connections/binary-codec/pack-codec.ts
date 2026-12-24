import {
  computeKnowledgePackDigest,
  type ConceptLexiconEntry,
  type ConnectionRule,
  type KnowledgeFact,
  type KnowledgePack
} from "@fluxiq/contracts/connections";
import { BinaryBufferReader } from "./buffer-reader.ts";
import { BinaryBufferWriter } from "./buffer-writer.ts";
import { decodeKnowledgeLayerCode, encodeKnowledgeLayerCode } from "./enum-codes.ts";
import {
  readFactBody,
  readLexiconBody,
  writeFactBody,
  writeLexiconBody
} from "./record-codec.ts";
import { readRuleBody, writeRuleBody } from "./rule-body.ts";
import { createSymbolInterner, createSymbolTable } from "./symbol-interner.ts";

export const KNOWLEDGE_PACK_BINARY_MAGIC = new Uint8Array([0x46, 0x58, 0x42, 0x31]);
export const KNOWLEDGE_PACK_BINARY_VERSION = 1;

const SHA256_OCTETS = 32;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

const PACK_FLAG_DESCRIPTION = 1 << 0;
const PACK_FLAG_ENVIRONMENT_ID = 1 << 1;
const PACK_FLAG_LICENSE = 1 << 2;
const PACK_FLAG_CREATED_AT = 1 << 3;
const PACK_FLAG_DEPENDS_ON = 1 << 4;
const PACK_FLAG_METADATA = 1 << 5;
const PACK_FLAG_EXPLICIT_DIGEST = 1 << 6;

function hexToDigestBytes(hex: string): Uint8Array {
  if (!SHA256_HEX_PATTERN.test(hex)) {
    throw new Error(`binary_codec.invalid_sha256_hex:${hex}`);
  }
  const bytes = new Uint8Array(SHA256_OCTETS);
  for (let index = 0; index < SHA256_OCTETS; index += 1) {
    const pair = hex.slice(index * 2, index * 2 + 2);
    bytes[index] = Number.parseInt(pair, 16);
  }
  return bytes;
}

function digestBytesToHex(bytes: Uint8Array): string {
  if (bytes.byteLength !== SHA256_OCTETS) {
    throw new Error(`binary_codec.invalid_sha256_byte_length:${String(bytes.byteLength)}`);
  }
  let hex = "";
  for (let index = 0; index < SHA256_OCTETS; index += 1) {
    const value = bytes[index];
    if (value === undefined) {
      throw new Error("binary_codec.invalid_sha256_byte");
    }
    hex += value.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Encodes a complete `KnowledgePack` into the compact `"FXB1"` binary format with a shared
 * interned UTF-8 string table, packed facts/lexicon/rules/metadata, and a 32-byte SHA-256 digest.
 */
export function encodeKnowledgePackBinary(pack: KnowledgePack): Uint8Array {
  const resolvedDigest = pack.digest ?? computeKnowledgePackDigest(pack);
  const digestBytes = hexToDigestBytes(resolvedDigest);
  const interner = createSymbolInterner();
  const body = new BinaryBufferWriter();

  let flags = 0;
  if (pack.description !== undefined) flags |= PACK_FLAG_DESCRIPTION;
  if (pack.environmentId !== undefined) flags |= PACK_FLAG_ENVIRONMENT_ID;
  if (pack.license !== undefined) flags |= PACK_FLAG_LICENSE;
  if (pack.createdAtMs !== undefined) flags |= PACK_FLAG_CREATED_AT;
  if (pack.dependsOn !== undefined) flags |= PACK_FLAG_DEPENDS_ON;
  if (pack.metadata !== undefined) flags |= PACK_FLAG_METADATA;
  if (pack.digest !== undefined) flags |= PACK_FLAG_EXPLICIT_DIGEST;

  body.writeByte(flags);
  body.writeSymbol(pack.schemaVersion, interner);
  body.writeSymbol(pack.id, interner);
  body.writeSymbol(pack.version, interner);
  body.writeSymbol(pack.name, interner);
  if (pack.description !== undefined) body.writeSymbol(pack.description, interner);
  body.writeByte(encodeKnowledgeLayerCode(pack.layer));
  if (pack.environmentId !== undefined) body.writeSymbol(pack.environmentId, interner);
  if (pack.license !== undefined) body.writeSymbol(pack.license, interner);
  if (pack.createdAtMs !== undefined) body.writeFloat64(pack.createdAtMs);
  if (pack.dependsOn !== undefined) body.writeSymbolArray(pack.dependsOn, interner);
  if (pack.metadata !== undefined) body.writeJsonObject(pack.metadata, interner);

  body.writeVarUint(pack.facts.length);
  for (const fact of pack.facts) {
    writeFactBody(body, fact, interner);
  }

  body.writeVarUint(pack.lexicon.length);
  for (const entry of pack.lexicon) {
    writeLexiconBody(body, entry, interner);
  }

  body.writeVarUint(pack.rules.length);
  for (const rule of pack.rules) {
    writeRuleBody(body, rule, interner);
  }

  const output = new BinaryBufferWriter();
  output.writeBytes(KNOWLEDGE_PACK_BINARY_MAGIC);
  output.writeByte(KNOWLEDGE_PACK_BINARY_VERSION);
  output.writeBytes(digestBytes);

  const symbols = interner.symbols();
  output.writeVarUint(symbols.length);
  for (const symbol of symbols) {
    output.writeString(symbol);
  }

  output.writeBytes(body.toUint8Array());
  return output.toUint8Array();
}

/**
 * Decodes a `"FXB1"` binary `KnowledgePack` and verifies its embedded SHA-256 digest.
 */
export function decodeKnowledgePackBinary(bytes: Uint8Array): KnowledgePack {
  const reader = new BinaryBufferReader(bytes);
  const magic = reader.readBytes(KNOWLEDGE_PACK_BINARY_MAGIC.byteLength);
  for (let index = 0; index < KNOWLEDGE_PACK_BINARY_MAGIC.byteLength; index += 1) {
    if (magic[index] !== KNOWLEDGE_PACK_BINARY_MAGIC[index]) {
      throw new Error("binary_codec.invalid_pack_magic");
    }
  }

  const version = reader.readByte();
  if (version !== KNOWLEDGE_PACK_BINARY_VERSION) {
    throw new Error(`binary_codec.unsupported_pack_version:${String(version)}`);
  }

  const storedDigest = digestBytesToHex(reader.readBytes(SHA256_OCTETS));

  const symbolCount = reader.readVarUint();
  const symbols: string[] = [];
  for (let index = 0; index < symbolCount; index += 1) {
    symbols.push(reader.readString());
  }
  const table = createSymbolTable(symbols);

  const flags = reader.readByte();
  const schemaVersion = reader.readSymbol(table);
  const id = reader.readSymbol(table);
  const packVersion = reader.readSymbol(table);
  const name = reader.readSymbol(table);
  const description = (flags & PACK_FLAG_DESCRIPTION) !== 0 ? reader.readSymbol(table) : undefined;
  const layer = decodeKnowledgeLayerCode(reader.readByte());
  const environmentId =
    (flags & PACK_FLAG_ENVIRONMENT_ID) !== 0 ? reader.readSymbol(table) : undefined;
  const license = (flags & PACK_FLAG_LICENSE) !== 0 ? reader.readSymbol(table) : undefined;
  const createdAtMs = (flags & PACK_FLAG_CREATED_AT) !== 0 ? reader.readFloat64() : undefined;
  const dependsOn =
    (flags & PACK_FLAG_DEPENDS_ON) !== 0 ? reader.readSymbolArray(table) : undefined;
  const metadata = (flags & PACK_FLAG_METADATA) !== 0 ? reader.readJsonObject(table) : undefined;
  const hasExplicitDigest = (flags & PACK_FLAG_EXPLICIT_DIGEST) !== 0;

  const factCount = reader.readVarUint();
  const facts: KnowledgeFact[] = [];
  for (let index = 0; index < factCount; index += 1) {
    facts.push(readFactBody(reader, table));
  }

  const lexiconCount = reader.readVarUint();
  const lexicon: ConceptLexiconEntry[] = [];
  for (let index = 0; index < lexiconCount; index += 1) {
    lexicon.push(readLexiconBody(reader, table));
  }

  const ruleCount = reader.readVarUint();
  const rules: ConnectionRule[] = [];
  for (let index = 0; index < ruleCount; index += 1) {
    rules.push(readRuleBody(reader, table));
  }

  if (reader.remaining !== 0) {
    throw new Error(`binary_codec.trailing_pack_bytes:${String(reader.remaining)}`);
  }

  const decoded: KnowledgePack = {
    schemaVersion,
    id,
    version: packVersion,
    name,
    ...(description !== undefined ? { description } : {}),
    layer,
    ...(environmentId !== undefined ? { environmentId } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(createdAtMs !== undefined ? { createdAtMs } : {}),
    ...(dependsOn !== undefined ? { dependsOn } : {}),
    facts,
    lexicon,
    rules,
    ...(metadata !== undefined ? { metadata } : {}),
    ...(hasExplicitDigest ? { digest: storedDigest } : {})
  };

  const actualDigest = computeKnowledgePackDigest(decoded);
  if (actualDigest !== storedDigest) {
    throw new Error(
      `binary_codec.pack_digest_mismatch:expected=${storedDigest},actual=${actualDigest}`
    );
  }

  return decoded;
}
