import { dataJsonPathSchema, findNonJsonPart, formatJsonPointer, type DataJsonPath } from "@fluxiq/contracts/fluxnode";
import type { JsonValue } from "../../../../../core/index.ts";
import { PipelineError } from "../errors/index.ts";
import type { JsonSelection } from "./selection.ts";

type Path = { key: string | number; parent: Path | undefined };
type Match = { value: JsonValue; path: Path | undefined };

function keysOf(value: JsonValue): Array<string | number> {
  if (Array.isArray(value)) return Array.from({ length: value.length }, (_, index) => index);
  return value !== null && typeof value === "object" ? Object.keys(value) : [];
}

function child(match: Match, key: string | number): Match | undefined {
  if (match.value === null || typeof match.value !== "object") return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(match.value, key);
  return descriptor && "value" in descriptor ? { value: descriptor.value as JsonValue, path: { key, parent: match.path } } : undefined;
}

function descendants(match: Match): Match[] {
  const found: Match[] = [];
  const pending = [match];
  while (pending.length) {
    const current = pending.pop()!;
    found.push(current);
    const keys = keysOf(current.value);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const next = child(current, keys[index]!);
      if (next) pending.push(next);
    }
  }
  return found;
}

/** Stable own-value selection. Descendants includes the current value, depth-first and pre-order. */
export function selectJsonValues(value: JsonValue, path: DataJsonPath): JsonSelection[] {
  const parsed = dataJsonPathSchema.safeParse(path);
  if (!parsed.success) throw new PipelineError("pipeline.json_path_invalid", "The JSON path is not valid.");
  if (findNonJsonPart(value) !== null) throw new PipelineError("pipeline.source_not_json", "The selected source is not JSON.");
  let matches: Match[] = [{ value, path: undefined }];
  for (const segment of parsed.data) {
    const next: Match[] = [];
    for (const match of matches) {
      if ("descendants" in segment) {
        for (const selected of descendants(match)) next.push(selected);
      }
      else if ("each" in segment) {
        for (const key of keysOf(match.value)) {
          const selected = child(match, key);
          if (selected) next.push(selected);
        }
      } else {
        const key = "key" in segment ? segment.key : segment.index;
        if (("index" in segment) !== Array.isArray(match.value)) continue;
        const selected = child(match, key);
        if (selected) next.push(selected);
      }
    }
    matches = next;
  }
  return matches.map((match) => {
    const path: Array<string | number> = [];
    for (let at = match.path; at; at = at.parent) path.push(at.key);
    return { value: match.value, pointer: formatJsonPointer(path.reverse()) };
  });
}
