import { automationStudioLlmTokenBudgetBytes, estimateAutomationStudioLlmTokensFromUtf8Bytes } from "../models/limits/index.ts";

/** Core's one request estimator (UTF-8 bytes / 3), applied to presented text; no second estimator. */
export const modelPresentationBudget = {
  method: "utf8-bytes/3" as const,
  /** The UTF-8 byte room an allowance gives, or undefined for anything but a positive safe integer. */
  bytes(allowanceTokens: unknown): number | undefined {
    return typeof allowanceTokens === "number" && Number.isSafeInteger(allowanceTokens) && allowanceTokens > 0 ? automationStudioLlmTokenBudgetBytes(allowanceTokens) : undefined;
  },
  tokens(bytes: number): number {
    return estimateAutomationStudioLlmTokensFromUtf8Bytes(bytes);
  },
  utf8(text: string): number {
    return Buffer.byteLength(text, "utf8");
  }
};
