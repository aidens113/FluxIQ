import type { EnvironmentNodeEvidence } from "../node-evidence.ts";
import { EntryList, type EntryRange } from "./entry-list.ts";

/** Entries whose evidence has one shape: which attributes they hold, how each is compared, and which unscored values they have. */
type Shaped = { shape: Shape; entries: { entry: number; evidence: EnvironmentNodeEvidence }[]; byValues: Map<string, Map<string, EntryList>> };
type Shape = { kinds: ReadonlyMap<string, Kind>; unscored: readonly boolean[] };
/** How a value stands against another that is compared exactly: it is itself compared exactly, it reads as text, or it never reads as the same. */
type Kind = "exact" | "text" | "other";

/** Past this many shapes, looking each one up is no longer a short way to the entries. */
const MOST_SHAPES = 64;

/**
 * Entries by the values that tell two nodes apart (`environmentNodesContradict`),
 * so that those a node is not told apart from are found without reading the
 * rest.
 */
export class SameValues {
  readonly #shapes = new Map<string, Shaped>();

  /** Entries are added in rising order. */
  add(entry: number, evidence: EnvironmentNodeEvidence): void {
    const shape = shapeOf(evidence);
    const key = JSON.stringify([[...shape.kinds].sort(([one], [other]) => (one < other ? -1 : 1)), shape.unscored]);
    let shaped = this.#shapes.get(key);
    if (!shaped) {
      shaped = { shape, entries: [], byValues: new Map() };
      this.#shapes.set(key, shaped);
    }
    shaped.entries.push({ entry, evidence });
  }

  /** Every entry the node is not told apart from, as lists; nothing where finding them is no short way. */
  lists(asked: EnvironmentNodeEvidence): EntryList[] | undefined {
    if (this.#shapes.size > MOST_SHAPES) return undefined;
    const shape = shapeOf(asked);
    const out: EntryList[] = [];
    for (const shaped of this.#shapes.values()) {
      const compared = comparedBy(shape, shaped.shape);
      if (compared === undefined) continue;
      const named = JSON.stringify([compared.names, compared.places]);
      let byValues = shaped.byValues.get(named);
      if (!byValues) {
        byValues = new Map();
        for (const { entry, evidence } of shaped.entries) {
          const values = valuesOf(evidence, compared);
          let list = byValues.get(values);
          if (!list) {
            list = new EntryList();
            byValues.set(values, list);
          }
          list.add(entry);
        }
        shaped.byValues.set(named, byValues);
      }
      const list = byValues.get(valuesOf(asked, compared));
      if (list) out.push(list);
    }
    return out;
  }

  static cost(lists: readonly EntryList[], skip: EntryRange): number {
    return lists.reduce((sum, list) => sum + list.cost(skip), 0);
  }
}

type Compared = { names: readonly string[]; places: readonly number[] };

/** What tells nodes of these two shapes apart: attributes by name and unscored values by place; nothing where no two of them can be the same. */
function comparedBy(one: Shape, other: Shape): Compared | undefined {
  const names: string[] = [];
  for (const [name, kind] of one.kinds) {
    const theirs = other.kinds.get(name);
    if (theirs === undefined || (kind !== "exact" && theirs !== "exact")) continue;
    if (kind === "other" || theirs === "other") return undefined;
    names.push(name);
  }
  return { names: names.sort(), places: one.unscored.flatMap((held, place) => (held && other.unscored[place] === true ? [place] : [])) };
}

function valuesOf(evidence: EnvironmentNodeEvidence, { names, places }: Compared): string {
  return JSON.stringify([names.map((name) => textOf(evidence, name)), places.map((place) => evidence.unscored[place])]);
}

function textOf(evidence: EnvironmentNodeEvidence, name: string): string | undefined {
  const value = evidence.prepared.get(name);
  return value && "normalized" in value ? value.normalized : undefined;
}

function shapeOf(evidence: EnvironmentNodeEvidence): Shape {
  const kinds = new Map<string, Kind>();
  for (const [name, value] of evidence.prepared) kinds.set(name, value.compare === "exact" ? "exact" : "normalized" in value ? "text" : "other");
  return { kinds, unscored: evidence.unscored.map((value) => value !== "") };
}
