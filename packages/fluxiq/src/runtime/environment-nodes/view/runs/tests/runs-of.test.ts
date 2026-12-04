import { describe, expect, it } from "vitest";
import type { EnvironmentViewEntry } from "../../entry.ts";
import { environmentViewRunsOf } from "../index.ts";

const entry = (shape: string, ...parts: string[]): EnvironmentViewEntry => ({ node: { ref: shape, attributes: {} }, children: [], shape, parts: new Set(parts) });
/** Each run as its records' lengths. */
const lengths = (siblings: EnvironmentViewEntry[]): number[][] => environmentViewRunsOf(siblings).map((records) => records.map((record) => record.length));
const times = <Item>(count: number, of: (at: number) => Item): Item[] => Array.from({ length: count }, (_, at) => of(at));

describe("environmentViewRunsOf", () => {
  it("gathers siblings of one shape side by side, and leaves another between them alone", () => {
    expect(lengths([entry("a"), entry("a"), entry("b"), entry("a"), entry("a"), entry("a")])).toEqual([[1, 1], [1], [1, 1, 1]]);
  });

  it("gathers siblings of different shapes that repeat in one order, and leaves what does not repeat", () => {
    expect(lengths([entry("x"), entry("a"), entry("b"), entry("a"), entry("b"), entry("a")])).toEqual([[1], [2, 2], [1]]);
    expect(lengths([entry("a"), entry("b"), entry("c"), entry("a"), entry("b"), entry("d")])).toEqual([[1], [1], [1], [1], [1], [1]]);
  });

  it("does not take a list between two headings for one record", () => {
    expect(lengths([entry("h"), ...times(5, () => entry("a")), entry("h"), ...times(5, () => entry("a"))])).toEqual([[1], [1, 1, 1, 1, 1], [1], [1, 1, 1, 1, 1]]);
  });

  it("takes siblings of one shape that alternate in what they are made of for one record, an odd one among many allowed", () => {
    const rows = (odd: number) => times(30, (at) => (at === odd ? [entry("row", "link"), entry("row", "age")] : [entry("row", "rank", "vote", "link"), entry("row", "score", "author")])).flat();
    expect(lengths(rows(-1))).toEqual([times(30, () => 2)]);
    expect(lengths(rows(11))).toEqual([times(30, () => 2)]);
    expect(lengths(rows(0))).toEqual([times(30, () => 2)]);
  });

  it("leaves records of one sibling alone, alike or with parts that come and go", () => {
    expect(lengths(times(24, () => entry("card", "title", "price")))).toEqual([times(24, () => 1)]);
    let seed = 7;
    const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let list = 0; list < 200; list += 1) {
      const cards = times(24, () => entry("card", "title", "price", ...["badge", "rating", "deal", "berth"].filter(() => chance() < 0.5)));
      expect(lengths(cards)).toEqual([times(24, () => 1)]);
    }
  });

  it("puts every sibling in exactly one record, in order", () => {
    const siblings = [entry("a"), entry("b"), entry("a"), entry("b"), entry("b"), entry("c"), entry("c"), entry("a")];
    expect(environmentViewRunsOf(siblings).flat(2)).toEqual(siblings);
    expect(environmentViewRunsOf([])).toEqual([]);
  });
});
