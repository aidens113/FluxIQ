import { numberBounds, type SchemaNode } from "../schema/index.ts";

/** What a value of this schema is, after "must be": "from 1000 to 45000 milliseconds", "true or false", "one of auto, always, off". */
export function fitsInWords(node: SchemaNode, unit: string, given: unknown): string | undefined {
  const definition = node._def;
  switch (definition.typeName) {
    case "ZodNumber": return numberInWords(node, unit, given);
    case "ZodBoolean": return "true or false";
    case "ZodEnum": return `one of ${(definition.values ?? []).join(", ")}`;
    case "ZodString": {
      const most = definition.checks?.find(({ kind }) => kind === "max")?.value;
      return most === undefined ? "text" : `text of 1 to ${most} characters`;
    }
    case "ZodArray": {
      const least = definition.minLength?.value;
      const most = definition.maxLength?.value;
      if (most === undefined) return "a list";
      return least === undefined ? `a list of at most ${most}` : `a list of ${least} to ${most}`;
    }
    case "ZodRecord":
    case "ZodObject":
    case "ZodDiscriminatedUnion": return "an object";
    default: return undefined;
  }
}

/** The bounds alone when the number given is of the right kind; the kind too when it is not. */
function numberInWords(node: SchemaNode, unit: string, given: unknown): string {
  const { whole, min, max } = numberBounds(node);
  const kind = typeof given === "number" && (!whole || Number.isInteger(given)) ? "" : whole ? "a whole number, " : "a number, ";
  if (min !== undefined && max !== undefined) return `${kind}from ${min} to ${max}${unit}`;
  if (min !== undefined) return `${kind}${min} or more${unit}`;
  return max === undefined ? (whole ? "a whole number" : "a number") : `${kind}at most ${max}${unit}`;
}
