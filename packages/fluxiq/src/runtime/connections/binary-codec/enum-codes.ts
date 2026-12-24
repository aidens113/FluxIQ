import {
  ACTION_SAFETY_LEVELS,
  EVIDENCE_GRADES,
  KNOWLEDGE_LAYERS,
  LEXICON_PARTS_OF_SPEECH,
  POLARITIES,
  TRUTH_VALUES,
  type ActionSafetyLevel,
  type ConnectionRule,
  type EvidenceGrade,
  type KnowledgeLayer,
  type LexiconPartOfSpeech,
  type Polarity,
  type TruthValue
} from "@fluxiq/contracts/connections";

export const RULE_KIND_CODES = ["fact", "transition", "method"] as const;

export type BinaryRuleKind = ConnectionRule["kind"];

function encodeEnum<T extends string>(
  table: readonly T[],
  value: T,
  label: string
): number {
  const index = table.indexOf(value);
  if (index < 0) {
    throw new Error(`binary_codec.invalid_${label}:${String(value)}`);
  }
  return index;
}

function decodeEnum<T extends string>(
  table: readonly T[],
  code: number,
  label: string
): T {
  const value = table[code];
  if (value === undefined) {
    throw new Error(`binary_codec.invalid_${label}_code:${String(code)}`);
  }
  return value;
}

/** Encodes a `KnowledgeLayer` as a compact integer code (0..3). */
export function encodeKnowledgeLayerCode(layer: KnowledgeLayer): number {
  return encodeEnum(KNOWLEDGE_LAYERS, layer, "knowledge_layer");
}

/** Decodes a compact integer code (0..3) back into a `KnowledgeLayer`. */
export function decodeKnowledgeLayerCode(code: number): KnowledgeLayer {
  return decodeEnum(KNOWLEDGE_LAYERS, code, "knowledge_layer");
}

/** Encodes an `EvidenceGrade` as a compact integer code (0..7). */
export function encodeEvidenceGradeCode(grade: EvidenceGrade): number {
  return encodeEnum(EVIDENCE_GRADES, grade, "evidence_grade");
}

/** Decodes a compact integer code (0..7) back into an `EvidenceGrade`. */
export function decodeEvidenceGradeCode(code: number): EvidenceGrade {
  return decodeEnum(EVIDENCE_GRADES, code, "evidence_grade");
}

/** Encodes a Kleene `TruthValue` as a compact integer code (0..2). */
export function encodeTruthValueCode(value: TruthValue): number {
  return encodeEnum(TRUTH_VALUES, value, "truth_value");
}

/** Decodes a compact integer code (0..2) back into a `TruthValue`. */
export function decodeTruthValueCode(code: number): TruthValue {
  return decodeEnum(TRUTH_VALUES, code, "truth_value");
}

/** Encodes a lexicon `Polarity` as a compact integer code (0..2). */
export function encodePolarityCode(polarity: Polarity): number {
  return encodeEnum(POLARITIES, polarity, "polarity");
}

/** Decodes a compact integer code (0..2) back into a `Polarity`. */
export function decodePolarityCode(code: number): Polarity {
  return decodeEnum(POLARITIES, code, "polarity");
}

/** Encodes a `LexiconPartOfSpeech` as a compact integer code (0..5). */
export function encodePartOfSpeechCode(pos: LexiconPartOfSpeech): number {
  return encodeEnum(LEXICON_PARTS_OF_SPEECH, pos, "part_of_speech");
}

/** Decodes a compact integer code (0..5) back into a `LexiconPartOfSpeech`. */
export function decodePartOfSpeechCode(code: number): LexiconPartOfSpeech {
  return decodeEnum(LEXICON_PARTS_OF_SPEECH, code, "part_of_speech");
}

/** Encodes an `ActionSafetyLevel` as a compact integer code (0..2). */
export function encodeSafetyLevelCode(safety: ActionSafetyLevel): number {
  return encodeEnum(ACTION_SAFETY_LEVELS, safety, "safety_level");
}

/** Decodes a compact integer code (0..2) back into an `ActionSafetyLevel`. */
export function decodeSafetyLevelCode(code: number): ActionSafetyLevel {
  return decodeEnum(ACTION_SAFETY_LEVELS, code, "safety_level");
}

/** Encodes a `ConnectionRule["kind"]` as a compact integer code (0..2). */
export function encodeRuleKindCode(kind: BinaryRuleKind): number {
  return encodeEnum(RULE_KIND_CODES, kind, "rule_kind");
}

/** Decodes a compact integer code (0..2) back into a `ConnectionRule["kind"]`. */
export function decodeRuleKindCode(code: number): BinaryRuleKind {
  return decodeEnum(RULE_KIND_CODES, code, "rule_kind");
}
