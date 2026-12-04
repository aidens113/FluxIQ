import { screenedEnvironmentViewText } from "../../../../runtime/environment-nodes/index.ts";

/**
 * A client's own text in data as a model may read it: the one screen a cell's
 * text, a column's label, and a name a call was read by all pass. It is the
 * view's own, by shape (credentials and card numbers). Data is never searched
 * for values: which of it a model is shown is decided by its column and by a
 * node's attributes, never by what a text happens to repeat.
 */
export function environmentDataText(text: string): string {
  return screenedEnvironmentViewText(text);
}
