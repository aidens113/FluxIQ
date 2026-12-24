import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  RuleProvenance
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonPrimitive, JsonValue } from "@fluxiq/contracts/core";
import { encodeTruthValueCode } from "./enum-codes.ts";
import type { BinarySymbolInterner } from "./symbol-interner.ts";

const TEXT_ENCODER = new TextEncoder();

export const JSON_TAG_NULL = 0;
export const JSON_TAG_FALSE = 1;
export const JSON_TAG_TRUE = 2;
export const JSON_TAG_UINT32 = 3;
export const JSON_TAG_FLOAT64 = 4;
export const JSON_TAG_STRING = 5;
export const JSON_TAG_ARRAY = 6;
export const JSON_TAG_OBJECT = 7;

export const TERM_TAG_LITERAL = 0;
export const TERM_TAG_NODE_ID = 1;
export const TERM_TAG_VARIABLE = 2;

const VARINT_DATA_MASK = 0x7f;
const VARINT_CONT_BIT = 0x80;
const VARINT_SHIFT = 7;

const PROVENANCE_FLAG_SOURCE = 1 << 0;
const PROVENANCE_FLAG_UPDATED_AT = 1 << 1;

function isValidUint32(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value >>> 0 === value;
}

/** Compact growable binary writer backed solely by `Uint8Array`, `DataView`, and `TextEncoder`. */
export class BinaryBufferWriter {
  private bytes: Uint8Array;
  private view: DataView;
  private offset = 0;

  constructor(initialCapacity = 0) {
    this.bytes = new Uint8Array(initialCapacity);
    this.view = new DataView(this.bytes.buffer);
  }

  get byteLength(): number {
    return this.offset;
  }

  private ensureCapacity(additionalBytes: number): void {
    const required = this.offset + additionalBytes;
    if (required <= this.bytes.length) {
      return;
    }
    let nextLength = this.bytes.length === 0 ? required : this.bytes.length;
    while (nextLength < required) {
      nextLength *= 2;
    }
    const grown = new Uint8Array(nextLength);
    grown.set(this.bytes.subarray(0, this.offset));
    this.bytes = grown;
    this.view = new DataView(grown.buffer);
  }

  writeByte(value: number): void {
    this.ensureCapacity(1);
    this.bytes[this.offset] = value & 0xff;
    this.offset += 1;
  }

  writeBytes(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    this.ensureCapacity(chunk.byteLength);
    this.bytes.set(chunk, this.offset);
    this.offset += chunk.byteLength;
  }

  writeBool(value: boolean): void {
    this.writeByte(value ? 1 : 0);
  }

  writeVarUint(value: number): void {
    if (!isValidUint32(value)) {
      throw new Error(`binary_codec.invalid_varuint:${String(value)}`);
    }
    let remaining = value >>> 0;
    while (remaining >= VARINT_CONT_BIT) {
      this.writeByte((remaining & VARINT_DATA_MASK) | VARINT_CONT_BIT);
      remaining = remaining >>> VARINT_SHIFT;
    }
    this.writeByte(remaining);
  }

  writeFloat64(value: number): void {
    if (!Number.isFinite(value)) {
      throw new Error(`binary_codec.non_finite_float64:${String(value)}`);
    }
    this.ensureCapacity(Float64Array.BYTES_PER_ELEMENT);
    this.view.setFloat64(this.offset, value, true);
    this.offset += Float64Array.BYTES_PER_ELEMENT;
  }

  writeString(value: string): void {
    const encoded = TEXT_ENCODER.encode(value);
    this.writeVarUint(encoded.byteLength);
    this.writeBytes(encoded);
  }

  writeSymbol(value: string, interner?: BinarySymbolInterner): void {
    if (interner !== undefined) {
      this.writeVarUint(interner.intern(value));
      return;
    }
    this.writeString(value);
  }

  writeSymbolArray(values: readonly string[], interner?: BinarySymbolInterner): void {
    this.writeVarUint(values.length);
    for (const value of values) {
      this.writeSymbol(value, interner);
    }
  }

  writeJsonPrimitive(value: JsonPrimitive, interner?: BinarySymbolInterner): void {
    if (value === null) {
      this.writeByte(JSON_TAG_NULL);
      return;
    }
    if (typeof value === "boolean") {
      this.writeByte(value ? JSON_TAG_TRUE : JSON_TAG_FALSE);
      return;
    }
    if (typeof value === "number") {
      if (isValidUint32(value) && !Object.is(value, -0)) {
        this.writeByte(JSON_TAG_UINT32);
        this.writeVarUint(value);
        return;
      }
      this.writeByte(JSON_TAG_FLOAT64);
      this.writeFloat64(value);
      return;
    }
    this.writeByte(JSON_TAG_STRING);
    this.writeSymbol(value, interner);
  }

  writeJsonValue(value: JsonValue, interner?: BinarySymbolInterner): void {
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "number" ||
      typeof value === "string"
    ) {
      this.writeJsonPrimitive(value, interner);
      return;
    }
    if (Array.isArray(value)) {
      this.writeByte(JSON_TAG_ARRAY);
      this.writeVarUint(value.length);
      for (const element of value) {
        this.writeJsonValue(element, interner);
      }
      return;
    }
    this.writeByte(JSON_TAG_OBJECT);
    this.writeJsonObjectEntries(value, interner);
  }

  writeJsonObject(value: JsonObject, interner?: BinarySymbolInterner): void {
    this.writeJsonObjectEntries(value, interner);
  }

  private writeJsonObjectEntries(value: JsonObject, interner?: BinarySymbolInterner): void {
    const entries = Object.entries(value);
    this.writeVarUint(entries.length);
    for (const [key, entryValue] of entries) {
      this.writeSymbol(key, interner);
      this.writeJsonValue(entryValue, interner);
    }
  }

  writeFactTerm(term: FactTerm, interner?: BinarySymbolInterner): void {
    if (term.kind === "literal") {
      this.writeByte(TERM_TAG_LITERAL);
      this.writeJsonPrimitive(term.value, interner);
      return;
    }
    if (term.kind === "nodeId") {
      this.writeByte(TERM_TAG_NODE_ID);
      this.writeSymbol(term.nodeId, interner);
      return;
    }
    const hasValueType = term.valueType !== undefined;
    this.writeByte(TERM_TAG_VARIABLE);
    this.writeByte(hasValueType ? 1 : 0);
    this.writeSymbol(term.name, interner);
    if (term.valueType !== undefined) {
      this.writeSymbol(term.valueType, interner);
    }
  }

  writeFactAtom(atom: FactAtom, interner?: BinarySymbolInterner): void {
    this.writeSymbol(atom.predicate, interner);
    this.writeVarUint(atom.args.length);
    for (const arg of atom.args) {
      this.writeFactTerm(arg, interner);
    }
  }

  writeConditionClause(clause: ConditionClause, interner?: BinarySymbolInterner): void {
    const truthFlag =
      clause.expectedTruth === undefined ? 0 : encodeTruthValueCode(clause.expectedTruth) + 1;
    this.writeByte(truthFlag);
    this.writeFactAtom(clause.atom, interner);
  }

  writeRuleProvenance(provenance: RuleProvenance, interner?: BinarySymbolInterner): void {
    let flags = 0;
    if (provenance.source !== undefined) flags |= PROVENANCE_FLAG_SOURCE;
    if (provenance.updatedAtMs !== undefined) flags |= PROVENANCE_FLAG_UPDATED_AT;
    this.writeByte(flags);
    this.writeVarUint(provenance.supportCount);
    this.writeVarUint(provenance.distinctContextCount);
    this.writeVarUint(provenance.logicalCounterexampleCount);
    this.writeVarUint(provenance.environmentFaultCount);
    this.writeFloat64(provenance.specificity);
    this.writeFloat64(provenance.recencyMs);
    this.writeFloat64(provenance.linguisticMatchStrength);
    this.writeSymbolArray(provenance.supportIds, interner);
    this.writeSymbolArray(provenance.logicalCounterexampleIds, interner);
    if (provenance.source !== undefined) {
      this.writeSymbol(provenance.source, interner);
    }
    if (provenance.updatedAtMs !== undefined) {
      this.writeFloat64(provenance.updatedAtMs);
    }
  }

  toUint8Array(): Uint8Array {
    return this.bytes.slice(0, this.offset);
  }
}
