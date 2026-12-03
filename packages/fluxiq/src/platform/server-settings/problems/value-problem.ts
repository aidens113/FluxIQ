import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { schemaAt, type SchemaNode } from "../schema/index.ts";
import { fitsInWords } from "./fits-in-words.ts";

/**
 * What is wrong with `value` at `path` inside it, or nothing when the setting's schema accepts it
 * there (another rule refused it, and its own words stand). A number or a true/false that does not
 * fit is said back; text never is, because it may be a secret put under the wrong name.
 */
export function valueProblem(definition: SettingDefinition<unknown>, value: unknown, path: readonly (string | number)[]): string | undefined {
  const parsed = definition.schema.safeParse(value);
  if (parsed.success) return undefined;
  const here = parsed.error.issues.find((issue) => issue.path.length === path.length && issue.path.every((name, index) => name === path[index]));
  if (here === undefined) return undefined;
  if (here.code === "unrecognized_keys") return `has names it does not take: ${here.keys.join(", ")}.`;
  if (here.code === "invalid_union_discriminator") return `must be one of ${here.options.map(String).join(", ")}.`;
  const given = path.reduce<unknown>((node, name) => (node as Record<string | number, unknown> | undefined)?.[name], value);
  if (given === undefined) return "is missing.";
  // Text inside a union's member has no one schema to describe, so its length is said from the issue.
  if (here.code === "too_big" && here.type === "string") return `must be at most ${String(here.maximum)} characters; it has ${String(given).length}.`;
  if (here.code === "too_small" && here.type === "string") return "must not be empty.";
  // A rule on text beyond its length has its own words (a model id's letters), and repeats no text.
  if (here.code === "invalid_string" && here.message !== "Invalid") return `is not valid: ${here.message}`;
  const node = schemaAt(definition.schema as unknown as SchemaNode, path);
  const fits = node === undefined ? undefined : fitsInWords(node, unitOf(definition.key), given);
  if (fits === undefined) return "is not valid here.";
  return `must be ${fits}${typeof given === "number" || typeof given === "boolean" ? `; it is ${given}` : ""}.`;
}

function unitOf(key: string): string {
  if (key.endsWith("Ms")) return " milliseconds";
  return key.endsWith("Usd") ? " dollars" : "";
}
