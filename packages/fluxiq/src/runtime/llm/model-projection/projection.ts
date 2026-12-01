import type { JsonObject } from "../../../core/index.ts";

/**
 * What a bound domain lets a model read of what Core is about to send it: given
 * a request's whole context, the same context with every value the domain does
 * not show replaced by what it does show. Pure, and it must not change the
 * value it is given. Core calls it on every request made for the domain's work
 * (`./provider.ts`), whichever part of Core wrote the text: a draft read back
 * from a saved Flow, a judge's trail, a repair's feedback, anything added later.
 */
export type AutomationStudioLlmModelProjection = (context: JsonObject) => JsonObject;
