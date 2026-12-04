import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { deepFold, jsonText } from "@fluxiq/contracts/json";
import type { JsonObject, JsonPrimitive, JsonValue } from "../../../../core/index.ts";
import { screenedEnvironmentViewValue } from "../../../../runtime/environment-nodes/index.ts";
import { environmentDataAttributeShown, environmentFoldedKey, environmentUnshownKey } from "../read/index.ts";
import { environmentDataText } from "./text.ts";

/**
 * One cell as the model may read it, whole or withheld, never cut. Text and
 * numbers pass the view's own screen (credential and card shapes). A list or an object is written as
 * JSON text, so no key of it is ever a key of the evidence, with every node in
 * it cut to the attributes the environment shows, and no key that names, in any
 * spelling, an attribute it does not. A value the item did not show is null.
 */
export function environmentCellForModel(environment: Environment, value: JsonValue | undefined): JsonPrimitive {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    const screened = screenedEnvironmentViewValue(value);
    return typeof screened === "number" ? value : String(screened);
  }
  return environmentDataText(typeof value === "string" ? value : jsonText(visible(environment, value)));
}

/** The value without anything of a node the environment does not show: a node is its shown attributes and its children. */
function visible(environment: Environment, whole: JsonValue): JsonValue {
  const hidden = (key: string): boolean => ["ref", "secret"].includes(environmentFoldedKey(key)) || environmentUnshownKey(environment, key);
  return deepFold<JsonValue, JsonValue>(whole, (value) => {
    if (Array.isArray(value)) return { inner: value, close: (items) => items };
    if (!isRecord(value)) return { result: value };
    const attributes = isRecord(value.rowNode) ? value.rowNode.attributes : value.attributes;
    if (isRecord(attributes)) {
      const shown = Object.keys(environment.attributes).filter((name) => environmentDataAttributeShown(environment, name) && Object.hasOwn(attributes, name));
      const out: [string, JsonValue][] = shown.map((name) => [name, attributes[name]!]);
      if (!Array.isArray(value.children)) return { result: Object.fromEntries(out) };
      return { inner: [value.children], close: ([children]) => Object.fromEntries([...out, ["children", children!]]) };
    }
    const entries = Object.entries(value).filter(([key]) => !hidden(key));
    return { inner: entries.map(([, item]) => item), close: (items) => Object.fromEntries(entries.map(([key], at) => [key, items[at]!])) };
  });
}

function isRecord(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
