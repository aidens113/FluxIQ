import type { EnvironmentReadColumn } from "../read/index.ts";
import { environmentDataText } from "./text.ts";

/** What a column is called where anyone reads of it, the model, a dataset or a chat: its label, or its id where the label is shaped as what no one may be shown. */
export function environmentColumnLabel(column: EnvironmentReadColumn): string {
  return environmentDataText(column.label) === column.label ? column.label : column.id;
}
