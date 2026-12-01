import type { EnvironmentNodeBounds, EnvironmentNodeCompare } from "@fluxiq/contracts/environment-nodes";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION } from "./calibration.ts";
import { normalizeEnvironmentNodeText } from "./normalized-text.ts";
import { environmentNodePathSegmentPattern } from "./path-segments.ts";

/**
 * One attribute value read once into the form its comparison works on, so a
 * value compared against many others is normalized and split only once.
 */
export type PreparedEnvironmentNodeAttribute =
  | { compare: "exact" | "loose"; normalized: string }
  | { compare: "text"; normalized: string; words: ReadonlySet<string> }
  | { compare: "path"; trimmed: string; segments: ReadonlySet<string> }
  | { compare: "set"; items: ReadonlySet<string> }
  | { compare: "pairs"; asked: ReadonlyArray<readonly [string, string]>; held: ReadonlyMap<string, string> }
  | { compare: "bounds"; bounds: EnvironmentNodeBounds };

/**
 * Reads one attribute value for a comparison kind, or `undefined` when there is
 * nothing to compare: absent, blank, empty, or of a shape the kind cannot read.
 * Numbers and booleans read as their canonical text; a list reads as text joined
 * by spaces, and a text reads as a list split on whitespace. `pairs` keeps the
 * pairs with a value as what a saved side asks for, and every pair as what a
 * candidate holds. A `path` splits into segments at whitespace and at the
 * characters of `separators`, the attribute's own when it declares them.
 */
export function prepareEnvironmentNodeAttribute(compare: EnvironmentNodeCompare, value: unknown, separators: string = CALIBRATION.path.separators): PreparedEnvironmentNodeAttribute | undefined {
  switch (compare) {
    case "set": {
      const items = listOf(value)?.map(normalizeEnvironmentNodeText).filter(Boolean);
      return items?.length ? { compare, items: new Set(items) } : undefined;
    }
    case "pairs": {
      const pairs = pairsOf(value);
      if (!pairs) return undefined;
      const held = new Map(pairs.map(([key, item]) => [key, normalizeEnvironmentNodeText(item)] as const));
      const asked = [...held].filter(([, item]) => item.length > 0);
      return asked.length ? { compare, asked, held } : undefined;
    }
    case "bounds":
      return isBounds(value) ? { compare, bounds: { x: value.x, y: value.y, width: value.width, height: value.height } } : undefined;
    case "path": {
      const text = textOf(value);
      if (text === undefined) return undefined;
      const trimmed = text.trim();
      return { compare, trimmed, segments: new Set(trimmed.split(environmentNodePathSegmentPattern(separators)).filter(Boolean).map(normalizeEnvironmentNodeText)) };
    }
    case "text": {
      const text = textOf(value);
      if (text === undefined) return undefined;
      const normalized = normalizeEnvironmentNodeText(text);
      return { compare, normalized, words: new Set(normalized.split(" ").filter(Boolean)) };
    }
    default: {
      const text = textOf(value);
      return text === undefined ? undefined : { compare, normalized: normalizeEnvironmentNodeText(text) };
    }
  }
}

function textOf(value: unknown): string | undefined {
  if (typeof value === "string") return hasText(value) ? value : undefined;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : undefined;
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const joined = value.filter((item): item is string => typeof item === "string" && hasText(item)).join(" ");
    return joined ? joined : undefined;
  }
  return undefined;
}

function listOf(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && hasText(item));
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  return undefined;
}

function pairsOf(value: unknown): Array<[string, string]> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value) || isBounds(value)) return undefined;
  return Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string");
}

function isBounds(value: unknown): value is EnvironmentNodeBounds {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const bounds = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every((key) => typeof bounds[key] === "number" && Number.isFinite(bounds[key]));
}

function hasText(value: string): boolean {
  return value.trim().length > 0;
}
