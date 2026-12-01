import { describe, expect, it } from "vitest";
import { automationStudioRecordJsonFragments } from "../index.ts";
import type { AutomationStudioRecordJsonFormatting } from "../index.ts";
import { historicalRecordJsonFragments } from "./historical-fragments.ts";

type Outcome = { fragments: string[]; error?: string };

function collect(source: Generator<string>): Outcome {
  const fragments: string[] = [];
  try {
    for (const fragment of source) fragments.push(fragment);
    return { fragments };
  } catch (error) {
    return { fragments, error: `${(error as Error).name}:${(error as Error).message}` };
  }
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TEXTS = ["", "a", "é", "😀", "\ud800", "x\udc00y", "\"\\\n\t\u0000\u001f", "  ", "__proto__", "constructor", "prototype", "10", "1", "Z", "a b"];

function generate(next: () => number, depth: number, legacy: boolean): unknown {
  const pick = Math.floor(next() * (depth > 4 ? 6 : 9));
  if (pick === 0) return null;
  if (pick === 1) return next() < 0.5;
  if (pick === 2) return [0, -0, 1.5, -42, 1e21, 5e-324][Math.floor(next() * 6)];
  if (pick === 3) return TEXTS[Math.floor(next() * TEXTS.length)]!.repeat(1 + Math.floor(next() * 3));
  if (pick === 4 && legacy) return [undefined, Number.NaN, Number.POSITIVE_INFINITY, () => 1, Symbol("s")][Math.floor(next() * 5)];
  if (pick === 5) return "plain";
  if (pick === 6 || pick === 7) {
    const array: unknown[] = [];
    const length = Math.floor(next() * 5);
    for (let index = 0; index < length; index += 1) array.push(generate(next, depth + 1, legacy));
    if (legacy && next() < 0.3) array.length += 2;
    if (!legacy && next() < 0.2) array.push(undefined);
    return array;
  }
  const record: Record<string, unknown> = {};
  const size = Math.floor(next() * 5);
  for (let index = 0; index < size; index += 1) Object.defineProperty(record, TEXTS[Math.floor(next() * TEXTS.length)]! + (index % 2 ? "" : String(index)), { value: generate(next, depth + 1, legacy), enumerable: true, writable: true, configurable: true });
  if (next() < 0.2) record.dropped = undefined;
  return record;
}

const FORMATTINGS: AutomationStudioRecordJsonFormatting[] = [{}, { legacyStable: true }, { compareKeys: (left, right) => left.localeCompare(right) }, { legacyStable: true, compareKeys: (left, right) => right < left ? -1 : right > left ? 1 : 0 }];

function same(value: unknown): void {
  for (const canonical of [false, true]) {
    for (const formatting of FORMATTINGS) expect(collect(automationStudioRecordJsonFragments(value, canonical, formatting))).toEqual(collect(historicalRecordJsonFragments(value, canonical, formatting)));
  }
}

describe("fragments on the resumable walker", () => {
  it("yields the historical fragments, fragment by fragment, for random values in every mode", () => {
    const next = random(1112);
    for (let round = 0; round < 1500; round += 1) same(generate(next, 0, round % 2 === 1));
  });

  it("matches historical fragments and refusals on edge values", () => {
    class Row { value = 1; }
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    const repeated = { shared: true };
    const sparse = new Array(3);
    sparse[1] = "middle";
    const ownProto: unknown = JSON.parse('{"z":1,"__proto__":{"polluted":true},"":0,"constructor":null}');
    for (const value of [undefined, null, 0, -0, false, "", [], {}, [[]], [{}], { a: [] }, cyclic, [repeated, repeated], sparse, new Row(), new Date(0), Number.NaN, Number.POSITIVE_INFINITY, () => 1, Symbol("x"), 1n, { n: 1n }, [1n], ownProto, { a: undefined, b: 1 }, [undefined, 1], { a: { b: Number.NaN } }]) same(value);
  });

  it("matches historical output on deep and wide values", () => {
    let deep: unknown = "é".repeat(5_000);
    for (let depth = 0; depth < 6_000; depth += 1) deep = depth % 2 ? { next: deep } : [deep, depth];
    same(deep);
    same(Array.from({ length: 20_000 }, (_, index) => ({ index, text: `row ${index}` })));
  });
});
