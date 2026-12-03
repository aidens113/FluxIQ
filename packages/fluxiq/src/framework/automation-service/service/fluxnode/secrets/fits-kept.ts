import { FLUXIQ_RUNTIME_WITHHELD_VALUE } from "../../../../../runtime/index.ts";
import type { JsonValue } from "../../../../../core/index.ts";

/**
 * Whether `given` could be the value a record kept as `kept`, with its secret texts withheld: the same in every part the
 * record holds, any text where it holds `[withheld]`. So a resume gives a run's secrets again and changes nothing else of
 * what it was asked to do; a secret that has changed since is taken.
 */
export function fluxNodeFitsKept(kept: JsonValue, given: JsonValue): boolean {
  if (typeof kept === "string") return typeof given === "string" && textFits(kept, given);
  if (kept === null || typeof kept !== "object") return kept === given;
  if (given === null || typeof given !== "object") return false;
  if (Array.isArray(kept)) return Array.isArray(given) && kept.length === given.length && kept.every((item, index) => fluxNodeFitsKept(item, given[index]!));
  if (Array.isArray(given)) return false;
  const names = Object.keys(kept);
  const plain = names.filter((name) => !name.includes(FLUXIQ_RUNTIME_WITHHELD_VALUE));
  const left = Object.keys(given).filter((name) => !plain.includes(name));
  // A name that was itself withheld can only be counted; a plain one must be there, with a value that fits.
  return left.length >= names.length - plain.length && (names.length > plain.length || left.length === 0) && plain.every((name) => Object.hasOwn(given, name) && fluxNodeFitsKept(kept[name]!, given[name]!));
}

/** Whether `given` reads as `kept` with some text in place of each marker, in order. */
function textFits(kept: string, given: string): boolean {
  const parts = kept.split(FLUXIQ_RUNTIME_WITHHELD_VALUE);
  if (parts.length === 1) return kept === given;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  if (!given.startsWith(first)) return false;
  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = given.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return given.length - last.length >= at && given.endsWith(last);
}
