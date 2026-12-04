import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { ENVIRONMENT_ROUTE_SAMPLE } from "./sample.ts";
import { ENVIRONMENT_ROUTE_VERSION } from "./version.ts";

/** Least share of controls two states of one place have in common. */
const SAME_PLACE_AT = 0.5;

type Signature = { controls: readonly string[]; whole: boolean; context: ReadonlyMap<string, string> };

/**
 * Whether a recorded signature describes the state observed now, and how close
 * the two are. They match when at least half their controls are the same and
 * their contexts agree: neither has one, or at least half the entries both name
 * have the same shape. A context only one side has agrees with nothing, and two
 * states with no control at all match nothing, since nothing says they are one
 * place. `closeness` is the share of controls in common, estimated from the two
 * samples as a bottom-k sketch is. A signature of another version never matches.
 */
export function compareEnvironmentRouteSignatures(recorded: JsonObject, observed: JsonObject): { matches: boolean; closeness: number } {
  const before = parsed(recorded);
  const now = parsed(observed);
  if (before === undefined || now === undefined) return { matches: false, closeness: 0 };
  const closeness = overlap(before, now);
  return { matches: closeness >= SAME_PLACE_AT && contextsAgree(before.context, now.context), closeness };
}

function overlap(left: Signature, right: Signature): number {
  if (left.controls.length === 0 || right.controls.length === 0) return 0;
  const union = [...new Set([...left.controls, ...right.controls])].sort();
  const sample = left.whole && right.whole ? union : union.slice(0, ENVIRONMENT_ROUTE_SAMPLE.controls);
  const inLeft = new Set(left.controls);
  const inRight = new Set(right.controls);
  return sample.filter((hash) => inLeft.has(hash) && inRight.has(hash)).length / sample.length;
}

function contextsAgree(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>): boolean {
  if (left.size === 0 && right.size === 0) return true;
  const shared = [...left.keys()].filter((name) => right.has(name));
  return shared.length > 0 && shared.filter((name) => left.get(name) === right.get(name)).length * 2 >= shared.length;
}

function parsed(signature: JsonObject): Signature | undefined {
  const { v, controls, count, context } = signature;
  if (v !== ENVIRONMENT_ROUTE_VERSION.signature || typeof count !== "number" || !isTexts(controls) || !isTexts(context)) return undefined;
  return { controls, whole: count === controls.length, context: new Map(context.map((entry): [string, string] => [entry.slice(0, entry.indexOf(":")), entry.slice(entry.indexOf(":") + 1)])) };
}

function isTexts(value: JsonValue | undefined): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
