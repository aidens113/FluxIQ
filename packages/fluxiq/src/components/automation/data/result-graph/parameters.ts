import { dataExpressionSchema, dataStepSchema } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import { compileRegexExtractor } from "../processing/regex/index.ts";

const shape = (value: unknown, required: readonly string[], optional: readonly string[] = []): value is JsonObject => !!value && typeof value === "object" && !Array.isArray(value)
  && required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => typeof key === "string" && (required.includes(key) || optional.includes(key)))
  && Object.values(Object.getOwnPropertyDescriptors(value)).every(entry => "value" in entry);

/** Shared closed validators for preflight AND the actual prepared node dispatch. */
export function validResultGraphParameters(definitionId: string, parameters: JsonObject, nodeId: string): boolean {
  if (definitionId === "builtin.control.start") return shape(parameters, ["emitTimestamp"], ["label"]) && parameters.emitTimestamp === false && (parameters.label === undefined || typeof parameters.label === "string");
  if (definitionId === "builtin.control.end") return shape(parameters, [], ["resultStatus", "message"]) && (parameters.message === undefined || typeof parameters.message === "string") && (parameters.resultStatus === undefined || ["success", "failed", "skipped"].includes(String(parameters.resultStatus)));
  if (definitionId === "builtin.control.branch") return shape(parameters, [], ["invert"]) && (parameters.invert === undefined || typeof parameters.invert === "boolean");
  if (definitionId === "builtin.data.result-source") return shape(parameters, ["source"]) && typeof parameters.source === "string" && /^[a-z][a-z0-9_-]{0,63}$/u.test(parameters.source);
  if (definitionId === "builtin.data.result-expression") return shape(parameters, ["expression"]) && dataExpressionSchema.safeParse(parameters.expression).success;
  if (definitionId !== "builtin.data.result-step" || !shape(parameters, ["step"])) return false;
  const parsed = dataStepSchema.safeParse(parameters.step);
  if (!parsed.success || parsed.data.id !== nodeId || parsed.data.input !== undefined) return false;
  const step = parsed.data;
  if (step.kind === "map" || step.kind === "sink") return false;
  if (step.kind === "transform" && (step.expression === undefined || step.callback !== undefined || step.batchSize !== undefined)) return false;
  if (step.kind === "regex") {
    try { compileRegexExtractor(step.pattern, step.flags, step.mode); }
    catch { return false; }
  }
  return step.kind !== "join" || "step" in step.with;
}
