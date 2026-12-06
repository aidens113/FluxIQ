import { isRecord } from "../provider-transport/index.ts";

/**
 * Moves top-level diagnosis fields down into `value.diagnosis` where the caller's
 * top-level schema is closed and only `diagnosis` declares those fields.
 *
 * Moves a key only when:
 * - top-level `schema` closes `additionalProperties === false` and omits that key,
 * - `value.diagnosis` is already a plain object (never replacing a non-object value),
 * - `schema.properties.diagnosis.properties` declares that key,
 * - no other structured property on `schema.properties` also declares it, and
 * - `value.diagnosis` does not already hold that key (so disagreements stay refused).
 */
export function automationStudioAnthropicReplyDiagnosisKeys(value: unknown, schema: unknown): unknown {
  if (!isRecord(value) || !isRecord(schema) || schema.additionalProperties !== false || !isRecord(schema.properties)) return value;
  const topProperties = schema.properties;
  const diagnosisSchema = topProperties.diagnosis;
  const diagnosis = value.diagnosis;
  if (!isRecord(diagnosisSchema) || !isRecord(diagnosisSchema.properties) || !isRecord(diagnosis)) return value;
  const diagnosisProperties = diagnosisSchema.properties;
  let repairedDiagnosis: Record<string, unknown> | undefined;
  let repairedTop: Record<string, unknown> | undefined;
  for (const [key, fieldValue] of Object.entries(value)) {
    if (Object.hasOwn(topProperties, key) || !Object.hasOwn(diagnosisProperties, key)) continue;
    const claimedElsewhere = Object.entries(topProperties).some(([name, propSchema]) =>
      name !== "diagnosis" && isRecord(propSchema) && isRecord(propSchema.properties) && Object.hasOwn(propSchema.properties, key)
    );
    if (claimedElsewhere || Object.hasOwn(diagnosis, key)) continue;
    repairedDiagnosis ??= { ...diagnosis };
    repairedTop ??= { ...value };
    repairedDiagnosis[key] = fieldValue;
    delete repairedTop[key];
  }
  if (!repairedTop || !repairedDiagnosis) return value;
  return { ...repairedTop, diagnosis: repairedDiagnosis };
}
