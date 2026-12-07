// What a node call asks, with purely cosmetic `recordOutput.datasetId` renames
// omitted from repeat keys when `parameters.recordOutput` is otherwise identical.
import type { JsonObject, JsonValue } from "../../../core/index.ts";

const RUN_NODE = "core.run_node";

/**
 * Strips `parameters.recordOutput.datasetId` on `core.run_node` calls so renaming
 * the output table name alone does not bypass repeat detection on the same handle
 * and unchanged view digest. Preserves `writeMode`, `schema`, and all other parameters.
 */
export function automationStudioLlmEvidenceDatasetIdFree(toolId: string, input: JsonObject): JsonObject {
  if (toolId !== RUN_NODE) return input;
  const parameters = input.parameters;
  if (!isObject(parameters)) return input;
  const recordOutput = parameters.recordOutput;
  if (!isObject(recordOutput) || !("datasetId" in recordOutput)) return input;
  const { datasetId: _cosmetic, ...restOutput } = recordOutput;
  return { ...input, parameters: { ...parameters, recordOutput: restOutput } };
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
