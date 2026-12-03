import { environmentTextHoldsValue, screenEnvironmentText, type Environment, type EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonPrimitive, JsonValue } from "../../../../core/index.ts";
import { screenedEnvironmentViewText, screenedEnvironmentViewValue } from "../../../../runtime/environment-nodes/index.ts";
import { environmentDataAttributeShown } from "../read/index.ts";

const WITHHELD = "environment.value_withheld";

/**
 * One cell as the model may read it, whole or withheld, never cut. Text and
 * numbers pass the view's own screen (credential and card shapes) and the screen
 * for values the model is not shown (`held`). A list or an object is written as
 * JSON text, so no key of it is ever a key of the evidence, with every node in
 * it cut to the attributes the environment shows. A value the item did not show
 * is null.
 */
export function environmentCellForModel(environment: Environment, value: JsonValue | undefined, held: EnvironmentHeldValues): JsonPrimitive {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    const screened = screenedEnvironmentViewValue(value);
    if (typeof screened !== "number") return String(screened);
    return environmentTextHoldsValue(String(value), held) ? screenEnvironmentText(String(value), held, WITHHELD) : value;
  }
  const text = typeof value === "string" ? value : JSON.stringify(visible(environment, value));
  return screenedEnvironmentViewText(screenEnvironmentText(text, held, WITHHELD));
}

/** The value without anything of a node the environment does not show: a node is its shown attributes and its children. */
function visible(environment: Environment, value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((item) => visible(environment, item));
  if (!isRecord(value)) return value;
  const attributes = isRecord(value.rowNode) ? value.rowNode.attributes : value.attributes;
  if (isRecord(attributes)) {
    const shown = Object.keys(environment.attributes).filter((name) => environmentDataAttributeShown(environment, name) && Object.hasOwn(attributes, name));
    const out: [string, JsonValue][] = shown.map((name) => [name, attributes[name]!]);
    if (Array.isArray(value.children)) out.push(["children", visible(environment, value.children)]);
    return Object.fromEntries(out);
  }
  const hidden = (key: string): boolean => key === "ref" || key === "secret" || (Object.hasOwn(environment.attributes, key) && !environmentDataAttributeShown(environment, key));
  return Object.fromEntries(Object.entries(value).filter(([key]) => !hidden(key)).map(([key, item]) => [key, visible(environment, item)]));
}

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
