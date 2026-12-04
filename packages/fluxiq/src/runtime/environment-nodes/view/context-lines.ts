import { formatEnvironmentAttributeValue } from "./format-attribute-value.ts";
import type { EnvironmentViewLine } from "./line.ts";
import { screenedEnvironmentViewText } from "./screen/index.ts";

/**
 * A view's `context` as the lines above its nodes, one `name: value` line per
 * entry in the entries' own order (a JavaScript object, and so the wire, puts
 * keys that read as whole numbers first). Name and value are each screened like
 * any shown value, then written as the `value` format writes text, quoted unless
 * it is one plain word, so neither can read as another line or the rest of one.
 * A line's key is its written name, told apart by its order where two names are
 * written the same.
 */
export function environmentViewContextLines(context: Readonly<Record<string, string>> | undefined): EnvironmentViewLine[] {
  if (context === undefined) return [];
  const written = (text: string) => formatEnvironmentAttributeValue(screenedEnvironmentViewText(text), "value");
  const taken = new Set<string>();
  return Object.entries(context).map(([name, value]) => {
    const label = written(name);
    let key = `context:${label}`;
    for (let next = 2; taken.has(key); next += 1) key = `context:${label}#${next}`;
    taken.add(key);
    return { key, text: `${label}: ${written(value)}` };
  });
}
