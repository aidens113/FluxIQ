import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { EnvironmentFoundValues } from "./found-values.ts";
import type { EnvironmentModelLens } from "./lens.ts";
import { environmentProjectedValue } from "./projected-value.ts";
import { environmentScreenedValue } from "./screened-value.ts";
import type { EnvironmentSeenValues } from "./seen-values.ts";

/**
 * What a model reads of any request on an environment's work (the binding's
 * `projectForModel`), in two lines:
 *
 * 1. By structure (`environmentProjectedValue`): an identity record exactly as
 *    Core writes it keeps only its attributes the model is shown, and every
 *    other value shaped like a record or an attribute map, however it is wrapped
 *    or written, is withheld whole.
 * 2. By value (`environmentScreenedValue`): text, keys and numbers that repeat a
 *    value the model is not shown, of a record met in this request or of a view
 *    a connected client sent (`EnvironmentSeenValues`), are withheld whole.
 *
 * A request whose whole context was withheld is sent as `{ withheld }`, never
 * as it was.
 */
export function environmentModelProjection(lens: EnvironmentModelLens, seen: EnvironmentSeenValues): (context: JsonObject) => JsonObject {
  return (context) => {
    const found = new EnvironmentFoundValues();
    const projected = environmentProjectedValue(lens, context, found);
    const held = [...seen.held(), found.held([lens.ownWords, ...seen.shownWords()])];
    return asObject(environmentScreenedValue(projected, held));
  };
}

function asObject(value: JsonValue): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : { withheld: value };
}
