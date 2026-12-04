import { environmentDataText } from "./text.ts";

/** A value's own text where the model may read all of it as it stands; undefined where any of it is withheld. */
export function environmentValueWords(value: string): string | undefined {
  return environmentDataText(value) === value ? value : undefined;
}
