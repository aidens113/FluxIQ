import type { EnvironmentNodeAttributeValue, EnvironmentNodeModelFormat } from "@fluxiq/contracts/environment-nodes";

const LINE_BREAKS = /[\r\n]+/g;

/**
 * Writes one attribute's value for a line. A string is JSON-quoted in `named` and `quoted`; in `value` it is written as is
 * with line breaks turned into one space. A number or boolean is written bare, and a list, map or box as compact JSON, in
 * every format (`quoted` adds no quotes to a value that is not a string).
 */
export function formatEnvironmentAttributeValue(value: EnvironmentNodeAttributeValue, format: EnvironmentNodeModelFormat): string {
  if (typeof value === "string") return format === "value" ? value.replace(LINE_BREAKS, " ") : JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
