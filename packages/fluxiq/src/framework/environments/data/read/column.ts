import type { EnvironmentDataColumn } from "@fluxiq/contracts/environment-nodes";

/**
 * A column as Core holds it. `id` is the one name it goes by everywhere in Core
 * (a row's key, a record field, a condition, a row binding).
 *
 * - `value`: an ordinary column, shown to the model.
 * - `node`: each row's item as a row node (its identity record), which a later
 *   step can be bound to; `shown` says whether the model sees the attributes
 *   the environment shows of it.
 * - `kept`: never shown. Its values are kept on the captured row, inside one
 *   value no model is shown (`EnvironmentReadData.keptId`).
 */
export type EnvironmentReadColumn = { id: string; key: string; label: string; kind: "value" | "node" | "kept"; shown: boolean; declared: EnvironmentDataColumn };
