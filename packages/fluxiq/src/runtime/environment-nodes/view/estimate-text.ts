import { estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../../models/limits/index.ts";

/** Estimated tokens of a text, by Core's UTF-8 bytes / 3 estimator. An estimate, never a provider count. */
export function estimateEnvironmentViewTokens(text: string): number {
  return estimateAutomationStudioLlmTokensFromUtf8Bytes(new TextEncoder().encode(text).length);
}
