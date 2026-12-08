import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import type { NeedHandlerRegistration } from "../../../fluxnode/overrides/handlers/index.ts";
import { needHandlersSchema } from "../../../fluxnode/overrides/handlers/index.ts";

/**
 * `handlers`: by id, who else is offered a person-needed moment while the person is asked (I4). Merged
 * by id: a higher layer's entry replaces a lower one whole, and `{ use: "off" }` drops it. The person
 * is never an entry and always answers last; a permission question is only ever relayed.
 */
export const handlersSetting: SettingDefinition<Record<string, NeedHandlerRegistration>> = {
  key: "handlers",
  schema: needHandlersSchema,
  default: {},
  description: "Who else is offered a moment that needs a person, such as a check only a person can pass, while the person is asked. The person can always answer, and a permission question is only passed on, never answered.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "entries",
  carrier: "overrides"
};
