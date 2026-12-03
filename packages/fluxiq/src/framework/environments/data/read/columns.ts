import type { Environment, EnvironmentDataColumn } from "@fluxiq/contracts/environment-nodes";
import { environmentDataAttributeShown } from "./attribute-shown.ts";
import type { EnvironmentReadColumn } from "./column.ts";
import { environmentColumnId } from "./column-id.ts";

/**
 * The declared columns as Core holds them, secret ones left out, in the
 * client's order. What the model is shown fails closed: a column is shown only
 * when it is not `hidden` and is not a reading of an attribute the environment
 * does not show. A column is a reading of the attribute it names, and of the
 * declared attribute its key or its label is spelled as.
 */
export function environmentReadColumns(environment: Environment, declared: readonly EnvironmentDataColumn[]): EnvironmentReadColumn[] {
  const taken = new Set<string>();
  const unshown = new Set(Object.keys(environment.attributes).filter((name) => !environmentDataAttributeShown(environment, name)).map(folded));
  const columns: EnvironmentReadColumn[] = [];
  declared.forEach((column, position) => {
    if (column.secret === true) return;
    const id = environmentColumnId(column.key, taken, position);
    taken.add(id);
    const label = column.label ?? column.key;
    const attributeShown = column.attribute === undefined || environmentDataAttributeShown(environment, column.attribute);
    const shown = column.hidden !== true && attributeShown && !unshown.has(folded(column.key)) && !unshown.has(folded(label));
    const kind = column.node === true ? "node" : shown ? "value" : "kept";
    columns.push({ id, key: column.key, label, kind, shown, declared: column });
  });
  return columns;
}

/** Letters and digits only, lower-cased: the spelling the model projection compares keys by. */
function folded(key: string): string {
  return key.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
