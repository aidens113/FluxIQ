import { jsonEqual } from "../../fluxnode/json-portable/index.ts";
import type { JsonValue } from "../../core.ts";
import { captureReadbackReceipt } from "./receipt.ts";

/** Exact receipts; array order matters, object property order does not. Invalid/accessor input refuses. */
export function automationStudioDatasetCaptureReceiptsEqual(left: unknown, right: unknown): boolean {
  try {
    const a = captureReadbackReceipt(left);
    const b = captureReadbackReceipt(right);
    return a !== undefined && b !== undefined && jsonEqual(a as unknown as JsonValue, b as unknown as JsonValue);
  } catch {
    return false;
  }
}
