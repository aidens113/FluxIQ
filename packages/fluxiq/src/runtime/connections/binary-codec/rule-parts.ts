import type {
  FactTerm,
  MethodLineage,
  MethodStep,
  TransitionActionSpec,
  TransitionExpectation
} from "@fluxiq/contracts/connections";
import type { BinaryBufferReader } from "./buffer-reader.ts";
import type { BinaryBufferWriter } from "./buffer-writer.ts";
import { decodeTruthValueCode, encodeTruthValueCode } from "./enum-codes.ts";
import type { BinarySymbolInterner, BinarySymbolTable } from "./symbol-interner.ts";

const ACTION_FLAG_TARGET = 1 << 0;
const ACTION_FLAG_PARAMS = 1 << 1;

const EXPECT_TAG_FACT = 0;
const EXPECT_TAG_NODE_ADDED = 1;
const EXPECT_TAG_NODE_REMOVED = 2;
const EXPECT_TAG_ATTR_CHANGED = 3;
const EXPECT_TAG_CONTEXT_CHANGED = 4;
const EXPECT_TAG_DATA_RETURNED = 5;

const STEP_TAG_SUBGOAL = 0;
const STEP_TAG_ACTION = 1;

const LINEAGE_FLAG_FLOW_ID = 1 << 0;
const LINEAGE_FLAG_CREATED_AT = 1 << 1;

function writeTermRecord(
  writer: BinaryBufferWriter,
  record: Readonly<Record<string, FactTerm>>,
  interner?: BinarySymbolInterner
): void {
  const entries = Object.entries(record);
  writer.writeVarUint(entries.length);
  for (const [key, term] of entries) {
    writer.writeSymbol(key, interner);
    writer.writeFactTerm(term, interner);
  }
}

function readTermRecord(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): Record<string, FactTerm> {
  const count = reader.readVarUint();
  const result: Record<string, FactTerm> = {};
  for (let index = 0; index < count; index += 1) {
    const key = reader.readSymbol(table);
    result[key] = reader.readFactTerm(table);
  }
  return result;
}

/** Encodes a `TransitionActionSpec` into an open `BinaryBufferWriter`. */
export function writeTransitionAction(
  writer: BinaryBufferWriter,
  spec: TransitionActionSpec,
  interner?: BinarySymbolInterner
): void {
  let flags = 0;
  if (spec.target !== undefined) flags |= ACTION_FLAG_TARGET;
  if (spec.params !== undefined) flags |= ACTION_FLAG_PARAMS;
  writer.writeByte(flags);
  writer.writeSymbol(spec.action, interner);
  if (spec.target !== undefined) {
    writer.writeFactTerm(spec.target, interner);
  }
  if (spec.params !== undefined) {
    writeTermRecord(writer, spec.params, interner);
  }
}

/** Decodes a `TransitionActionSpec` from an open `BinaryBufferReader`. */
export function readTransitionAction(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): TransitionActionSpec {
  const flags = reader.readByte();
  const action = reader.readSymbol(table);
  const target = (flags & ACTION_FLAG_TARGET) !== 0 ? reader.readFactTerm(table) : undefined;
  const params = (flags & ACTION_FLAG_PARAMS) !== 0 ? readTermRecord(reader, table) : undefined;
  return {
    action,
    ...(target !== undefined ? { target } : {}),
    ...(params !== undefined ? { params } : {})
  };
}

/** Encodes a `TransitionExpectation` into an open `BinaryBufferWriter`. */
export function writeTransitionExpectation(
  writer: BinaryBufferWriter,
  expectation: TransitionExpectation,
  interner?: BinarySymbolInterner
): void {
  if (expectation.kind === "fact") {
    writer.writeByte(EXPECT_TAG_FACT);
    writer.writeByte(
      expectation.truth === undefined ? 0 : encodeTruthValueCode(expectation.truth) + 1
    );
    writer.writeFactAtom(expectation.atom, interner);
    return;
  }
  if (expectation.kind === "node_added") {
    writer.writeByte(EXPECT_TAG_NODE_ADDED);
    const flags =
      (expectation.nodeVar !== undefined ? 1 : 0) |
      (expectation.nodePattern !== undefined ? 2 : 0);
    writer.writeByte(flags);
    if (expectation.nodeVar !== undefined) writer.writeSymbol(expectation.nodeVar, interner);
    if (expectation.nodePattern !== undefined) writer.writeFactAtom(expectation.nodePattern, interner);
    return;
  }
  if (expectation.kind === "node_removed") {
    writer.writeByte(EXPECT_TAG_NODE_REMOVED);
    writer.writeFactTerm(expectation.target, interner);
    return;
  }
  if (expectation.kind === "attr_changed") {
    writer.writeByte(EXPECT_TAG_ATTR_CHANGED);
    writer.writeByte(expectation.expectedValue !== undefined ? 1 : 0);
    writer.writeFactTerm(expectation.target, interner);
    writer.writeSymbol(expectation.attribute, interner);
    if (expectation.expectedValue !== undefined) {
      writer.writeFactTerm(expectation.expectedValue, interner);
    }
    return;
  }
  if (expectation.kind === "context_changed") {
    writer.writeByte(EXPECT_TAG_CONTEXT_CHANGED);
    writer.writeByte(expectation.expectedValue !== undefined ? 1 : 0);
    writer.writeSymbol(expectation.field, interner);
    if (expectation.expectedValue !== undefined) {
      writer.writeFactTerm(expectation.expectedValue, interner);
    }
    return;
  }
  writer.writeByte(EXPECT_TAG_DATA_RETURNED);
  const flags =
    (expectation.key !== undefined ? 1 : 0) | (expectation.valueVar !== undefined ? 2 : 0);
  writer.writeByte(flags);
  if (expectation.key !== undefined) writer.writeSymbol(expectation.key, interner);
  if (expectation.valueVar !== undefined) writer.writeSymbol(expectation.valueVar, interner);
}

/** Decodes a `TransitionExpectation` from an open `BinaryBufferReader`. */
export function readTransitionExpectation(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): TransitionExpectation {
  const tag = reader.readByte();
  if (tag === EXPECT_TAG_FACT) {
    const truthFlag = reader.readByte();
    const atom = reader.readFactAtom(table);
    return {
      kind: "fact",
      atom,
      ...(truthFlag > 0 ? { truth: decodeTruthValueCode(truthFlag - 1) } : {})
    };
  }
  if (tag === EXPECT_TAG_NODE_ADDED) {
    const flags = reader.readByte();
    const nodeVar = (flags & 1) !== 0 ? reader.readSymbol(table) : undefined;
    const nodePattern = (flags & 2) !== 0 ? reader.readFactAtom(table) : undefined;
    return {
      kind: "node_added",
      ...(nodeVar !== undefined ? { nodeVar } : {}),
      ...(nodePattern !== undefined ? { nodePattern } : {})
    };
  }
  if (tag === EXPECT_TAG_NODE_REMOVED) {
    return {
      kind: "node_removed",
      target: reader.readFactTerm(table)
    };
  }
  if (tag === EXPECT_TAG_ATTR_CHANGED) {
    const hasExpected = reader.readByte() !== 0;
    const target = reader.readFactTerm(table);
    const attribute = reader.readSymbol(table);
    const expectedValue = hasExpected ? reader.readFactTerm(table) : undefined;
    return {
      kind: "attr_changed",
      target,
      attribute,
      ...(expectedValue !== undefined ? { expectedValue } : {})
    };
  }
  if (tag === EXPECT_TAG_CONTEXT_CHANGED) {
    const hasExpected = reader.readByte() !== 0;
    const field = reader.readSymbol(table);
    const expectedValue = hasExpected ? reader.readFactTerm(table) : undefined;
    return {
      kind: "context_changed",
      field,
      ...(expectedValue !== undefined ? { expectedValue } : {})
    };
  }
  if (tag === EXPECT_TAG_DATA_RETURNED) {
    const flags = reader.readByte();
    const key = (flags & 1) !== 0 ? reader.readSymbol(table) : undefined;
    const valueVar = (flags & 2) !== 0 ? reader.readSymbol(table) : undefined;
    return {
      kind: "data_returned",
      ...(key !== undefined ? { key } : {}),
      ...(valueVar !== undefined ? { valueVar } : {})
    };
  }
  throw new Error(`binary_codec.invalid_expectation_tag:${String(tag)}`);
}

/** Encodes a `MethodStep` into an open `BinaryBufferWriter`. */
export function writeMethodStep(
  writer: BinaryBufferWriter,
  step: MethodStep,
  interner?: BinarySymbolInterner
): void {
  if (step.kind === "subgoal") {
    writer.writeByte(STEP_TAG_SUBGOAL);
    writer.writeByte(step.bindings !== undefined ? 1 : 0);
    writer.writeFactAtom(step.goal, interner);
    if (step.bindings !== undefined) {
      writeTermRecord(writer, step.bindings, interner);
    }
    return;
  }
  writer.writeByte(STEP_TAG_ACTION);
  writer.writeByte(step.ruleId !== undefined ? 1 : 0);
  writeTransitionAction(writer, step.action, interner);
  if (step.ruleId !== undefined) {
    writer.writeSymbol(step.ruleId, interner);
  }
}

/** Decodes a `MethodStep` from an open `BinaryBufferReader`. */
export function readMethodStep(reader: BinaryBufferReader, table?: BinarySymbolTable): MethodStep {
  const tag = reader.readByte();
  if (tag === STEP_TAG_SUBGOAL) {
    const hasBindings = reader.readByte() !== 0;
    const goal = reader.readFactAtom(table);
    const bindings = hasBindings ? readTermRecord(reader, table) : undefined;
    return {
      kind: "subgoal",
      goal,
      ...(bindings !== undefined ? { bindings } : {})
    };
  }
  if (tag === STEP_TAG_ACTION) {
    const hasRuleId = reader.readByte() !== 0;
    const action = readTransitionAction(reader, table);
    const ruleId = hasRuleId ? reader.readSymbol(table) : undefined;
    return {
      kind: "action",
      action,
      ...(ruleId !== undefined ? { ruleId } : {})
    };
  }
  throw new Error(`binary_codec.invalid_method_step_tag:${String(tag)}`);
}

/** Encodes a `MethodLineage` into an open `BinaryBufferWriter`. */
export function writeMethodLineage(
  writer: BinaryBufferWriter,
  lineage: MethodLineage,
  interner?: BinarySymbolInterner
): void {
  let flags = 0;
  if (lineage.compiledFlowId !== undefined) flags |= LINEAGE_FLAG_FLOW_ID;
  if (lineage.createdAtMs !== undefined) flags |= LINEAGE_FLAG_CREATED_AT;
  writer.writeByte(flags);
  writer.writeSymbolArray(lineage.derivedFromRules, interner);
  writer.writeSymbolArray(lineage.derivedFromObservationIds, interner);
  if (lineage.compiledFlowId !== undefined) {
    writer.writeSymbol(lineage.compiledFlowId, interner);
  }
  if (lineage.createdAtMs !== undefined) {
    writer.writeFloat64(lineage.createdAtMs);
  }
}

/** Decodes a `MethodLineage` from an open `BinaryBufferReader`. */
export function readMethodLineage(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): MethodLineage {
  const flags = reader.readByte();
  const derivedFromRules = reader.readSymbolArray(table);
  const derivedFromObservationIds = reader.readSymbolArray(table);
  const compiledFlowId = (flags & LINEAGE_FLAG_FLOW_ID) !== 0 ? reader.readSymbol(table) : undefined;
  const createdAtMs = (flags & LINEAGE_FLAG_CREATED_AT) !== 0 ? reader.readFloat64() : undefined;
  return {
    derivedFromRules,
    derivedFromObservationIds,
    ...(compiledFlowId !== undefined ? { compiledFlowId } : {}),
    ...(createdAtMs !== undefined ? { createdAtMs } : {})
  };
}
