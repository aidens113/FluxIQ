import type {
  ConditionClause,
  FactAtom,
  FactTerm,
  RuleProvenance
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonPrimitive, JsonValue } from "@fluxiq/contracts/core";
import {
  JSON_TAG_ARRAY,
  JSON_TAG_FALSE,
  JSON_TAG_FLOAT64,
  JSON_TAG_NULL,
  JSON_TAG_OBJECT,
  JSON_TAG_STRING,
  JSON_TAG_TRUE,
  JSON_TAG_UINT32,
  TERM_TAG_LITERAL,
  TERM_TAG_NODE_ID,
  TERM_TAG_VARIABLE
} from "./buffer-writer.ts";
import { decodeTruthValueCode } from "./enum-codes.ts";
import type { BinarySymbolTable } from "./symbol-interner.ts";

const TEXT_DECODER = new TextDecoder("utf-8", { fatal: true });

const VARINT_DATA_MASK = 0x7f;
const VARINT_CONT_BIT = 0x80;
const VARINT_RADIX = 128;
const VARINT_SHIFT = 7;
const UINT32_BITS = Uint32Array.BYTES_PER_ELEMENT * 8;

const PROVENANCE_FLAG_SOURCE = 1 << 0;
const PROVENANCE_FLAG_UPDATED_AT = 1 << 1;

/** Symmetric binary reader backed solely by `Uint8Array`, `DataView`, and `TextDecoder`. */
export class BinaryBufferReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  private assertAvailable(length: number): void {
    if (length < 0 || this.offset + length > this.bytes.byteLength) {
      throw new Error(
        `binary_codec.unexpected_eof:offset=${String(this.offset)},need=${String(length)},len=${String(this.bytes.byteLength)}`
      );
    }
  }

  readByte(): number {
    this.assertAvailable(1);
    const value = this.bytes[this.offset];
    this.offset += 1;
    if (value === undefined) {
      throw new Error("binary_codec.unexpected_eof");
    }
    return value;
  }

  readBytes(length: number): Uint8Array {
    this.assertAvailable(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  readBool(): boolean {
    const value = this.readByte();
    if (value === 0) return false;
    if (value === 1) return true;
    throw new Error(`binary_codec.invalid_bool:${String(value)}`);
  }

  readVarUint(): number {
    let result = 0;
    let multiplier = 1;
    for (let bits = 0; bits < UINT32_BITS + VARINT_SHIFT; bits += VARINT_SHIFT) {
      const byte = this.readByte();
      result += (byte & VARINT_DATA_MASK) * multiplier;
      if ((byte & VARINT_CONT_BIT) === 0) {
        if (result >>> 0 !== result) {
          throw new Error(`binary_codec.varuint_overflow:${String(result)}`);
        }
        return result;
      }
      multiplier *= VARINT_RADIX;
    }
    throw new Error("binary_codec.varuint_too_long");
  }

  readFloat64(): number {
    this.assertAvailable(Float64Array.BYTES_PER_ELEMENT);
    const value = this.view.getFloat64(this.offset, true);
    this.offset += Float64Array.BYTES_PER_ELEMENT;
    if (!Number.isFinite(value)) {
      throw new Error(`binary_codec.non_finite_float64:${String(value)}`);
    }
    return value;
  }

  readString(): string {
    const byteLength = this.readVarUint();
    const slice = this.readBytes(byteLength);
    return TEXT_DECODER.decode(slice);
  }

  readSymbol(table?: BinarySymbolTable): string {
    if (table !== undefined) {
      return table.resolve(this.readVarUint());
    }
    return this.readString();
  }

  readSymbolArray(table?: BinarySymbolTable): string[] {
    const count = this.readVarUint();
    const values: string[] = [];
    for (let index = 0; index < count; index += 1) {
      values.push(this.readSymbol(table));
    }
    return values;
  }

  readJsonPrimitive(table?: BinarySymbolTable): JsonPrimitive {
    const tag = this.readByte();
    if (tag === JSON_TAG_NULL) return null;
    if (tag === JSON_TAG_FALSE) return false;
    if (tag === JSON_TAG_TRUE) return true;
    if (tag === JSON_TAG_UINT32) return this.readVarUint();
    if (tag === JSON_TAG_FLOAT64) return this.readFloat64();
    if (tag === JSON_TAG_STRING) return this.readSymbol(table);
    throw new Error(`binary_codec.invalid_json_primitive_tag:${String(tag)}`);
  }

  readJsonValue(table?: BinarySymbolTable): JsonValue {
    const tag = this.readByte();
    if (tag === JSON_TAG_NULL) return null;
    if (tag === JSON_TAG_FALSE) return false;
    if (tag === JSON_TAG_TRUE) return true;
    if (tag === JSON_TAG_UINT32) return this.readVarUint();
    if (tag === JSON_TAG_FLOAT64) return this.readFloat64();
    if (tag === JSON_TAG_STRING) return this.readSymbol(table);
    if (tag === JSON_TAG_ARRAY) {
      const length = this.readVarUint();
      const items: JsonValue[] = [];
      for (let index = 0; index < length; index += 1) {
        items.push(this.readJsonValue(table));
      }
      return items;
    }
    if (tag === JSON_TAG_OBJECT) {
      return this.readJsonObject(table);
    }
    throw new Error(`binary_codec.invalid_json_value_tag:${String(tag)}`);
  }

  readJsonObject(table?: BinarySymbolTable): JsonObject {
    const count = this.readVarUint();
    const result: JsonObject = {};
    for (let index = 0; index < count; index += 1) {
      const key = this.readSymbol(table);
      result[key] = this.readJsonValue(table);
    }
    return result;
  }

  readFactTerm(table?: BinarySymbolTable): FactTerm {
    const tag = this.readByte();
    if (tag === TERM_TAG_LITERAL) {
      return {
        kind: "literal",
        value: this.readJsonPrimitive(table)
      };
    }
    if (tag === TERM_TAG_NODE_ID) {
      return {
        kind: "nodeId",
        nodeId: this.readSymbol(table)
      };
    }
    if (tag === TERM_TAG_VARIABLE) {
      const hasValueType = this.readByte() !== 0;
      const name = this.readSymbol(table);
      if (hasValueType) {
        const valueType = this.readSymbol(table);
        return { kind: "variable", name, valueType };
      }
      return { kind: "variable", name };
    }
    throw new Error(`binary_codec.invalid_fact_term_tag:${String(tag)}`);
  }

  readFactAtom(table?: BinarySymbolTable): FactAtom {
    const predicate = this.readSymbol(table);
    const argCount = this.readVarUint();
    const args: FactTerm[] = [];
    for (let index = 0; index < argCount; index += 1) {
      args.push(this.readFactTerm(table));
    }
    return { predicate, args };
  }

  readConditionClause(table?: BinarySymbolTable): ConditionClause {
    const truthFlag = this.readByte();
    const atom = this.readFactAtom(table);
    if (truthFlag === 0) {
      return { atom };
    }
    return {
      atom,
      expectedTruth: decodeTruthValueCode(truthFlag - 1)
    };
  }

  readRuleProvenance(table?: BinarySymbolTable): RuleProvenance {
    const flags = this.readByte();
    const supportCount = this.readVarUint();
    const distinctContextCount = this.readVarUint();
    const logicalCounterexampleCount = this.readVarUint();
    const environmentFaultCount = this.readVarUint();
    const specificity = this.readFloat64();
    const recencyMs = this.readFloat64();
    const linguisticMatchStrength = this.readFloat64();
    const supportIds = this.readSymbolArray(table);
    const logicalCounterexampleIds = this.readSymbolArray(table);
    const source = (flags & PROVENANCE_FLAG_SOURCE) !== 0 ? this.readSymbol(table) : undefined;
    const updatedAtMs = (flags & PROVENANCE_FLAG_UPDATED_AT) !== 0 ? this.readFloat64() : undefined;

    return {
      supportCount,
      distinctContextCount,
      logicalCounterexampleCount,
      environmentFaultCount,
      specificity,
      recencyMs,
      linguisticMatchStrength,
      supportIds,
      logicalCounterexampleIds,
      ...(source !== undefined ? { source } : {}),
      ...(updatedAtMs !== undefined ? { updatedAtMs } : {})
    };
  }
}
