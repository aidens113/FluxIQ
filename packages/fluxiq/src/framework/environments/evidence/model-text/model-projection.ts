import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentModelLens } from "./lens.ts";
import { environmentProjectedValue } from "./projected-value.ts";

/**
 * What a model reads of any request on an environment's work (the binding's
 * `projectForModel`): every node record Core wrote in it keeps only the
 * attributes the environment shows (`environmentProjectedValue`), and the rest
 * of the request, the person's words and Core's own included, is as it was.
 *
 * Nothing in a request is searched for values. An attribute the environment does
 * not show reaches no carrier in the first place: a view, an answer and a preview
 * are written from shown attributes, and a client's own words are screened for
 * secrets where they arrive (`../../client-text/`).
 */
export function environmentModelProjection(lens: EnvironmentModelLens): (context: JsonObject) => JsonObject {
  return (context) => environmentProjectedValue(lens, context) as JsonObject;
}
