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
 * A column whose key is shaped like a credential has no name anyone may be
 * shown: it is no column, and its values stay with the captured rows as an
 * undeclared key's do.
 */
export function environmentReadColumns(environment: Environment, declared: readonly EnvironmentDataColumn[]): EnvironmentReadColumn[] {
  return declared.flatMap((column): EnvironmentReadColumn[] => {
    if (column.secret === true || screenedEnvironmentViewText(column.key) !== column.key) return [];
    const id = environmentColumnId(column.key);
    const label = column.label ?? column.key;
    const attributeShown = column.attribute === undefined || environmentDataAttributeShown(environment, column.attribute);
    const shown = column.hidden !== true && attributeShown && !environmentUnshownKey(environment, column.key) && !environmentUnshownKey(environment, label);
    const kind = column.node === true ? "node" : shown ? "value" : "kept";
    return [{ id, key: column.key, label, kind, shown, declared: column }];
  });
}
