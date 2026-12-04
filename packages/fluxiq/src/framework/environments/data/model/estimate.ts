import { estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../../../runtime/models/limits/index.ts";

/** Estimated tokens of a value written as JSON, by Core's UTF-8 bytes / 3 estimator. An estimate, never a provider count. */
export function estimateEnvironmentDataTokens(value: unknown): number {
  return estimateAutomationStudioLlmTokensFromUtf8Bytes(Buffer.byteLength(JSON.stringify(value), "utf8"));
}
