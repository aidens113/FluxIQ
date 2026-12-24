import type {
  ConnectionRule,
  FactRule,
  MethodRule,
  MethodStep,
  TransitionExpectation,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { BinaryBufferReader } from "./buffer-reader.ts";
import type { BinaryBufferWriter } from "./buffer-writer.ts";
import {
  decodeEvidenceGradeCode,
  decodeKnowledgeLayerCode,
  decodeRuleKindCode,
  decodeSafetyLevelCode,
  decodeTruthValueCode,
  encodeEvidenceGradeCode,
  encodeKnowledgeLayerCode,
  encodeRuleKindCode,
  encodeSafetyLevelCode,
  encodeTruthValueCode
} from "./enum-codes.ts";
import {
  readMethodLineage,
  readMethodStep,
  readTransitionAction,
  readTransitionExpectation,
  writeMethodLineage,
  writeMethodStep,
  writeTransitionAction,
  writeTransitionExpectation
} from "./rule-parts.ts";
import type { BinarySymbolInterner, BinarySymbolTable } from "./symbol-interner.ts";

const RULE_FLAG_NAME = 1 << 0;
const RULE_FLAG_DESCRIPTION = 1 << 1;
const RULE_FLAG_HAS_ENABLED = 1 << 2;
const RULE_FLAG_ENABLED_TRUE = 1 << 3;
const RULE_FLAG_ASSERT_TRUTH = 1 << 4;

/** Encodes a `ConnectionRule` body directly into an open `BinaryBufferWriter`. */
export function writeRuleBody(
  writer: BinaryBufferWriter,
  rule: ConnectionRule,
  interner?: BinarySymbolInterner
): void {
  writer.writeByte(encodeRuleKindCode(rule.kind));
  let flags = 0;
  if (rule.name !== undefined) flags |= RULE_FLAG_NAME;
  if (rule.description !== undefined) flags |= RULE_FLAG_DESCRIPTION;
  if (rule.enabled !== undefined) {
    flags |= RULE_FLAG_HAS_ENABLED;
    if (rule.enabled) flags |= RULE_FLAG_ENABLED_TRUE;
  }
  if (rule.kind === "fact" && rule.assertTruth !== undefined) {
    flags |= RULE_FLAG_ASSERT_TRUTH;
  }
  writer.writeByte(flags);
  writer.writeSymbol(rule.id, interner);
  if (rule.name !== undefined) writer.writeSymbol(rule.name, interner);
  if (rule.description !== undefined) writer.writeSymbol(rule.description, interner);
  writer.writeByte(encodeKnowledgeLayerCode(rule.layer));
  writer.writeByte(encodeEvidenceGradeCode(rule.evidenceGrade));
  writer.writeRuleProvenance(rule.provenance, interner);

  writer.writeVarUint(rule.when.length);
  for (const clause of rule.when) {
    writer.writeConditionClause(clause, interner);
  }

  if (rule.kind === "fact") {
    writer.writeVarUint(rule.stratum);
    writer.writeFactAtom(rule.assert, interner);
    if (rule.assertTruth !== undefined) {
      writer.writeByte(encodeTruthValueCode(rule.assertTruth));
    }
    return;
  }

  if (rule.kind === "transition") {
    writeTransitionAction(writer, rule.do, interner);
    writer.writeVarUint(rule.expect.length);
    for (const expectation of rule.expect) {
      writeTransitionExpectation(writer, expectation, interner);
    }
    writer.writeByte(encodeSafetyLevelCode(rule.safety));
    return;
  }

  writer.writeFactAtom(rule.goal, interner);
  writer.writeVarUint(rule.steps.length);
  for (const step of rule.steps) {
    writeMethodStep(writer, step, interner);
  }
  writer.writeVarUint(rule.verify.length);
  for (const clause of rule.verify) {
    writer.writeConditionClause(clause, interner);
  }
  writeMethodLineage(writer, rule.lineage, interner);
}

/** Decodes a `ConnectionRule` body directly from an open `BinaryBufferReader`. */
export function readRuleBody(
  reader: BinaryBufferReader,
  table?: BinarySymbolTable
): ConnectionRule {
  const kind = decodeRuleKindCode(reader.readByte());
  const flags = reader.readByte();
  const id = reader.readSymbol(table);
  const name = (flags & RULE_FLAG_NAME) !== 0 ? reader.readSymbol(table) : undefined;
  const description = (flags & RULE_FLAG_DESCRIPTION) !== 0 ? reader.readSymbol(table) : undefined;
  const enabled =
    (flags & RULE_FLAG_HAS_ENABLED) !== 0 ? (flags & RULE_FLAG_ENABLED_TRUE) !== 0 : undefined;
  const layer = decodeKnowledgeLayerCode(reader.readByte());
  const evidenceGrade = decodeEvidenceGradeCode(reader.readByte());
  const provenance = reader.readRuleProvenance(table);

  const whenCount = reader.readVarUint();
  const when = [];
  for (let index = 0; index < whenCount; index += 1) {
    when.push(reader.readConditionClause(table));
  }

  if (kind === "fact") {
    const stratum = reader.readVarUint();
    const assertAtom = reader.readFactAtom(table);
    const assertTruth =
      (flags & RULE_FLAG_ASSERT_TRUTH) !== 0 ? decodeTruthValueCode(reader.readByte()) : undefined;
    const factRule: FactRule = {
      kind: "fact",
      id,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      stratum,
      layer,
      evidenceGrade,
      provenance,
      when,
      assert: assertAtom,
      ...(assertTruth !== undefined ? { assertTruth } : {}),
      ...(enabled !== undefined ? { enabled } : {})
    };
    return factRule;
  }

  if (kind === "transition") {
    const actionSpec = readTransitionAction(reader, table);
    const expectCount = reader.readVarUint();
    const expect: TransitionExpectation[] = [];
    for (let index = 0; index < expectCount; index += 1) {
      expect.push(readTransitionExpectation(reader, table));
    }
    const safety = decodeSafetyLevelCode(reader.readByte());
    const transitionRule: TransitionRule = {
      kind: "transition",
      id,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      layer,
      evidenceGrade,
      provenance,
      when,
      do: actionSpec,
      expect,
      safety,
      ...(enabled !== undefined ? { enabled } : {})
    };
    return transitionRule;
  }

  const goal = reader.readFactAtom(table);
  const stepCount = reader.readVarUint();
  const steps: MethodStep[] = [];
  for (let index = 0; index < stepCount; index += 1) {
    steps.push(readMethodStep(reader, table));
  }
  const verifyCount = reader.readVarUint();
  const verify = [];
  for (let index = 0; index < verifyCount; index += 1) {
    verify.push(reader.readConditionClause(table));
  }
  const lineage = readMethodLineage(reader, table);

  const methodRule: MethodRule = {
    kind: "method",
    id,
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
    layer,
    evidenceGrade,
    provenance,
    goal,
    when,
    steps,
    verify,
    lineage,
    ...(enabled !== undefined ? { enabled } : {})
  };
  return methodRule;
}
