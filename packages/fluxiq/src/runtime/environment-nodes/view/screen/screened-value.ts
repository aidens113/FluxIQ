import type { EnvironmentNodeAttributeValue } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "./screened-text.ts";
import { ENVIRONMENT_VIEW_WITHHELD_VALUE } from "./withheld-value.ts";

/**
 * One shown attribute value as the model may read it: each string in it, a
 * list's items and a map's keys and values included, through
 * `screenedEnvironmentViewText`, and a number that reads as a card number
 * replaced whole. A true-or-false value and a box of numbers say nothing a
 * screen looks for. A value with nothing to screen comes back as itself.
 */
export function screenedEnvironmentViewValue(value: EnvironmentNodeAttributeValue): EnvironmentNodeAttributeValue {
  if (typeof value === "string") return screenedEnvironmentViewText(value);
  if (typeof value === "number") return screenedEnvironmentViewText(String(value)) === String(value) ? value : ENVIRONMENT_VIEW_WITHHELD_VALUE;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const items = (value as readonly string[]).map(screenedEnvironmentViewText);
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  const entries = Object.entries(value as Readonly<Record<string, string | number>>);
  const screened = entries.map(([key, item]): [string, string | number] => [screenedEnvironmentViewText(key), typeof item === "string" ? screenedEnvironmentViewText(item) : item]);
  const changed = screened.some(([key, item], index) => key !== entries[index]![0] || item !== entries[index]![1]);
  // Built with `Object.fromEntries`, which defines each key as data, so a key such as `__proto__` stays a key.
  return changed ? (Object.fromEntries(screened) as EnvironmentNodeAttributeValue) : value;
}
