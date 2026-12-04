import type { EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentReadColumn } from "../read/index.ts";
import { environmentDataText } from "./text.ts";

/** What a column is called where anyone reads of it, the model, a dataset or a chat: its label, or its id where any of the label is withheld. */
export function environmentColumnLabel(column: EnvironmentReadColumn, held: EnvironmentHeldValues): string {
  return environmentDataText(column.label, held) === column.label ? column.label : column.id;
}
