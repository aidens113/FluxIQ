import { serializeAutomationStudioRecordJson } from "../record-sets/json/index.ts";
import { isStackExhausted } from "./stack-exhausted.ts";

/**
 * A JSON value as the text `JSON.stringify` writes of it, however deep it nests.
 * The platform's own writer calls itself per level and runs out of stack within
 * a couple of thousand; what it cannot write is written without doing so.
 */
export function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (error) {
    if (!isStackExhausted(error)) throw error;
    return serializeAutomationStudioRecordJson(value);
  }
}
