import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentHeldNodes } from "./held-nodes.ts";
import { sameEnvironmentNode } from "./same-node.ts";
import type { EnvironmentItemSameness } from "./sameness.ts";

/**
 * Whether a value a read gave is the item a step was bound to, by the nodes it
 * holds and by its texts. It is the same item when every node is the same node
 * and every text the same, spacing and case aside; a row whose control reads the
 * same on every row ("Open") is told by its texts, and an item that is only a
 * node by that node. It is another item when a node is another node, or when
 * not one of its texts is the same. Anything between says neither: one item's
 * count, time or state may have changed, and two items may share a kind. A
 * number or a flag may change on one item, so it says nothing. A row with no
 * node needs two texts to be told by.
 */
export function sameEnvironmentItem(rules: EnvironmentNodeRules, saved: JsonValue, other: JsonValue): EnvironmentItemSameness {
  const nodes = environmentHeldNodes(saved);
  const others = environmentHeldNodes(other);
  const each = [...nodes].map(([field, node]): EnvironmentItemSameness => {
    const found = others.get(field);
    return found === undefined ? "unclear" : sameEnvironmentNode(rules, node, found);
  });
  const texts = textsOf(saved);
  if (nodes.size === 0 && texts.size < LEAST_TEXTS) return "unidentifiable";
  if (texts.size > 0) each.push(sameTexts(texts, textsOf(other)));
  const known = each.filter((sameness) => sameness !== "unidentifiable");
  if (known.length === 0) return "unidentifiable";
  if (known.includes("different")) return "different";
  return known.includes("unclear") ? "unclear" : "same";
}

/** The fewest texts a row with no node is told from another by. */
const LEAST_TEXTS = 2;

function sameTexts(saved: ReadonlyMap<string, string>, other: ReadonlyMap<string, string>): EnvironmentItemSameness {
  const agreeing = [...saved].filter(([field, text]) => other.get(field) === text).length;
  if (agreeing === saved.size) return "same";
  return agreeing === 0 && [...saved.keys()].every((field) => other.has(field)) ? "different" : "unclear";
}

/** A row's texts that say something in words, by field. */
function textsOf(value: JsonValue): ReadonlyMap<string, string> {
  if (!isRow(value)) return new Map();
  return new Map(Object.entries(value).flatMap(([field, held]): [string, string][] => {
    const text = typeof held === "string" ? held.replace(/\s+/gu, " ").trim().toLowerCase() : "";
    return /\p{L}/u.test(text) ? [[field, text]] : [];
  }));
}

function isRow(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
