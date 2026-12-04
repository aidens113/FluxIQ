import type { Environment, EnvironmentDataColumn } from "@fluxiq/contracts/environment-nodes";
import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";
import { environmentDataAttributeShown } from "./attribute-shown.ts";
import type { EnvironmentReadColumn } from "./column.ts";
import { environmentColumnId } from "./column-id.ts";
import { environmentUnshownKey } from "./unshown-key.ts";

/**
 * The declared columns as Core holds them, secret ones left out, in the
 * client's order. What the model is shown fails closed: a column is shown only
 * when it is not `hidden` and is not a reading of an attribute the environment
 * does not show. A column is a reading of the attribute it names, and of the
 * declared attribute its key or its label is spelled as.
 *
 * `text` is the screen the rows' own text goes through. A column whose key does
 * not pass it, or is shaped like a credential, has no name anyone may be shown:
 * it is no column, and its values stay with the captured rows as an undeclared
 * key's do. A label that does not pass is replaced by the column's id.
 */
export function environmentReadColumns(environment: Environment, declared: readonly EnvironmentDataColumn[], text: (value: string) => string): EnvironmentReadColumn[] {
  return declared.flatMap((column): EnvironmentReadColumn[] => {
    if (column.secret === true || text(column.key) !== column.key || screenedEnvironmentViewText(column.key) !== column.key) return [];
    const id = environmentColumnId(column.key);
    const given = column.label ?? column.key;
    const label = text(given) === given ? given : id;
    const attributeShown = column.attribute === undefined || environmentDataAttributeShown(environment, column.attribute);
    const shown = column.hidden !== true && attributeShown && !environmentUnshownKey(environment, column.key) && !environmentUnshownKey(environment, given);
    const kind = column.node === true ? "node" : shown ? "value" : "kept";
    return [{ id, key: column.key, label, kind, shown, declared: column }];
  });
}
