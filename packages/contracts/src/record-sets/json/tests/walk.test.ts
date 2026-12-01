import { describe, expect, it } from "vitest";
import { automationStudioRecordJsonWalker, serializeAutomationStudioRecordJson } from "../index.ts";
import type { AutomationStudioRecordJsonPosition, AutomationStudioRecordJsonWalkOptions } from "../index.ts";

function freeze<T>(value: T): T {
  const pending: unknown[] = [value];
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== "object" || Object.isFrozen(current)) continue;
    for (const key of Object.keys(current)) pending.push(Object.getOwnPropertyDescriptor(current, key)!.value);
    Object.freeze(current);
  }
  return value;
}

function drain(value: unknown, options: AutomationStudioRecordJsonWalkOptions, from?: AutomationStudioRecordJsonPosition): string[] {
  const walker = automationStudioRecordJsonWalker(value, options, from);
  const fragments: string[] = [];
  for (let fragment = walker.next(); fragment !== undefined; fragment = walker.next()) fragments.push(fragment);
  return fragments;
}

const OWN: AutomationStudioRecordJsonWalkOptions = { canonical: true, read: "frozen-own-data" };

describe("resumable JSON walker", () => {
  it("resumes from every position with exactly the remaining fragments", () => {
    const value = freeze(JSON.parse('{"b":[1,{"x":"\\u00e9\\ud83d\\ude00","__proto__":[]},null,false,0],"a":"","":{"z":[[],{}]}}'));
    for (const options of [{ canonical: true }, OWN, { ...OWN, leafUnits: 1 }, { canonical: false, leafUnits: 2 }]) {
      const whole = drain(value, options);
      const walker = automationStudioRecordJsonWalker(value, options);
      for (let index = 0; index <= whole.length; index += 1) {
        expect(drain(value, options, walker.position())).toEqual(whole.slice(index));
        walker.next();
      }
    }
  });

  it("splits huge strings and keys into bounded pieces with identical canonical bytes", () => {
    const key = "k😀".repeat(5_000);
    const text = "é\"\\\n\ud800x😀".repeat(20_000);
    const value = freeze({ [key]: text, small: "s" });
    const pieces = drain(value, { ...OWN, leafUnits: 7 });
    expect(pieces.join("")).toBe(serializeAutomationStudioRecordJson(value, true));
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(7 * 6 + 3);
    for (const units of [1, 2, 3]) expect(drain("😀😀a", { leafUnits: units }).join("")).toBe(JSON.stringify("😀😀a"));
    expect(drain("😀", { leafUnits: 1 })).toEqual(["\"😀\""]);
  });

  it("walks 12000-level JSON and resumes in the middle", () => {
    let value: unknown = "leaf";
    for (let depth = 0; depth < 12_000; depth += 1) value = depth % 2 ? { next: value } : [value];
    freeze(value);
    const walker = automationStudioRecordJsonWalker(value, OWN);
    const head: string[] = [];
    for (let index = 0; index < 9_000; index += 1) head.push(walker.next()!);
    const tail = drain(value, OWN, walker.position());
    expect(head.join("") + tail.join("")).toBe(serializeAutomationStudioRecordJson(value, true));
  });

  it("reads own data only: no getter, setter, inherited member or prototype write", () => {
    let calls = 0;
    const getter = Object.freeze(Object.defineProperty({}, "secret", { get: () => {
      calls += 1;
      return "hidden";
    }, enumerable: true }));
    expect(() => drain(getter, OWN)).toThrow("records.invalid_json");
    expect(calls).toBe(0);
    const inherited = Object.freeze(Object.create(Object.freeze({ inherited: 1 })) as object);
    expect(() => drain(inherited, OWN)).toThrow("records.invalid_json");
    expect(() => drain({ open: 1 }, OWN)).toThrow("records.mutable_json");
    expect(() => drain(freeze([1, [2]]).concat([[3]]), OWN)).toThrow("records.mutable_json");
    const named = freeze(JSON.parse('{"__proto__":{"polluted":true},"constructor":0,"prototype":false,"":null,"u":"\\u0000"}'));
    expect(drain(named, OWN).join("")).toBe(serializeAutomationStudioRecordJson(named, true));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const withUndefined = Object.freeze({ a: undefined, b: Object.freeze([undefined, 1]) });
    expect(drain(withUndefined, OWN).join("")).toBe('{"b":[null,1]}');
  });

  it("surfaces Proxy trap failures without reading through getters", () => {
    const target = Object.freeze({ a: 1 });
    const hostile = new Proxy(target, { getOwnPropertyDescriptor: () => { throw new Error("private value 42"); } });
    expect(() => drain(hostile, OWN)).toThrow();
    let gets = 0;
    const counted = new Proxy(target, { get: (object, key) => {
      gets += 1;
      return Reflect.get(object, key);
    } });
    expect(drain(counted, OWN).join("")).toBe('{"a":1}');
    expect(gets).toBe(0);
  });

  it("refuses foreign positions and mismatched options", () => {
    const one = freeze({ a: [1, 2] });
    const two = freeze({ a: [1, 2] });
    const walker = automationStudioRecordJsonWalker(one, OWN);
    walker.next();
    const position = walker.position();
    expect(() => automationStudioRecordJsonWalker(two, OWN, position)).toThrow("records.invalid_position");
    expect(() => automationStudioRecordJsonWalker(one, { ...OWN, leafUnits: 3 }, position)).toThrow("records.invalid_position");
    expect(() => automationStudioRecordJsonWalker(one, OWN, Object.freeze({}) as AutomationStudioRecordJsonPosition)).toThrow("records.invalid_position");
    expect(() => automationStudioRecordJsonWalker(one, { read: "frozen-own-data", formatting: { legacyStable: true } })).toThrow("records.invalid_walk_options");
    expect(() => automationStudioRecordJsonWalker(one, { leafUnits: 0 })).toThrow("records.invalid_walk_options");
  });
});
