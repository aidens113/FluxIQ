import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../core/index.ts";
import { createModelJsonPresenter } from "../index.ts";
import type { ModelPresentationAuthority, ModelPresentationRequest, ModelPresentationResult, ModelPresentationSubject } from "../index.ts";
import { canonical, deepFreeze, drain, expectHonest } from "./drain.ts";

const authority = (): ModelPresentationAuthority => ({ owner: {}, generation: {} });

function unicodeText(length: number): string {
  const alphabet = ["a", "é", "中", "😀", "\"", "\\", "\n", "\u0001", " ", "\ud800", " "];
  let text = "";
  for (let index = 0; text.length < length; index += 1) text += alphabet[(index * 7 + (index >> 3)) % alphabet.length];
  return text;
}

function deep(levels: number): JsonValue {
  let value: JsonValue = "bottom";
  for (let depth = 0; depth < levels; depth += 1) value = depth % 2 ? { next: value } : [value];
  return value;
}

function retained(subject: ModelPresentationSubject) {
  const presenter = createModelJsonPresenter();
  const owner = authority();
  return { presenter, owner, handle: presenter.retain(owner, deepFreeze(subject)).handle };
}

describe("complete continuation across budgets", () => {
  it("drains 10,002 records to every exact record and the exact canonical bytes, late-only value included", async () => {
    const rows = Array.from({ length: 10_002 }, (_, index) => ({ id: index, name: `row ${index}`, flag: index % 3 === 0, empty: "", zero: 0, none: null }));
    (rows[10_001] as Record<string, unknown>).lateOnly = "only in the last row";
    const { presenter, owner, handle } = retained({ kind: "records", records: rows });
    for (const allowance of [220, 20_000]) {
      const records = await drain(presenter, owner, handle, "records", "", allowance);
      expect(records.records.size).toBe(10_002);
      for (const [index, text] of records.records) expect(text).toBe(canonical(rows[index]));
      expect(records.records.get(10_001)).toContain("only in the last row");
      const json = await drain(presenter, owner, handle, "json", "", allowance);
      expect(json.json).toBe(canonical(rows));
      expect(json.pages.at(-1)!.coverage.total).toBe(Buffer.byteLength(canonical(rows)));
      if (allowance === 220) expect(Math.min(records.pages.length, json.pages.length)).toBeGreaterThan(1_000);
    }
    const children = await drain(presenter, owner, handle, "structure", "/10001", 200);
    expect(children.children.map((child) => (child as { key: string }).key)).toEqual(["empty", "flag", "id", "lateOnly", "name", "none", "zero"]);
  }, 120_000);

  it("drains a huge Unicode scalar and a huge key exactly, never splitting a code point", async () => {
    const text = unicodeText(120_001);
    const key = unicodeText(30_000);
    const value = { [key]: text, small: 1 };
    const { presenter, owner, handle } = retained({ kind: "value", value });
    for (const allowance of [150, 50_000]) {
      expect((await drain(presenter, owner, handle, "json", "/small", allowance)).json).toBe("1");
      const whole = await drain(presenter, owner, handle, "json", "", allowance);
      expect(whole.json).toBe(canonical(value));
      if (allowance === 150) expect(whole.pages.length).toBeGreaterThan(500);
      expect(Buffer.byteLength(whole.json)).toBe(whole.pages[0]!.node.canonicalBytes);
    }
    const structure = await drain(presenter, owner, handle, "structure", "", 300);
    expect(structure.children[0]).toMatchObject({ ordinal: 0, keyShown: false, keyBytes: Buffer.byteLength(JSON.stringify(key)), type: "string" });
    expect(structure.children[1]).toMatchObject({ key: "small", type: "number", canonicalBytes: 1 });
    const records = retained({ kind: "records", records: [text, "after"] });
    const drained = await drain(records.presenter, records.owner, records.handle, "records", "", 200);
    expect(drained.records.get(0)).toBe(JSON.stringify(text));
    expect(drained.records.get(1)).toBe("\"after\"");
  }, 120_000);

  it("drains 12000-level JSON and reaches its bottom by pointer", async () => {
    const value = deep(12_000);
    const { presenter, owner, handle } = retained({ kind: "value", value });
    for (const allowance of [400, 100_000]) expect((await drain(presenter, owner, handle, "json", "", allowance)).json).toBe(canonical(value));
    const pointer = Array.from({ length: 12_000 }, (_, depth) => ((12_000 - 1 - depth) % 2 ? "/next" : "/0")).join("");
    const bottom = await presenter.present(owner, { handle, mode: "json", pointer }, { allowanceTokens: 30_000 });
    expectHonest(bottom, 30_000);
    expect(bottom).toMatchObject({ status: "shown", complete: true, node: { type: "string" } });
    expect(JSON.parse(bottom.text).json).toBe("\"bottom\"");
  }, 120_000);

  it("shows explicit empty, primitive and record forms, never as overflow", async () => {
    for (const value of [0, false, null, "", [], {}, -0]) {
      const { presenter, owner, handle } = retained({ kind: "value", value });
      for (const mode of ["structure", "json"] as const) {
        const result = await presenter.present(owner, { handle, mode }, { allowanceTokens: 200 });
        expectHonest(result, 200);
        expect(result).toMatchObject({ status: "shown", complete: true, next: null });
        if (mode === "json") expect(JSON.parse(result.text).json).toBe(canonical(value));
      }
    }
    const empty = retained({ kind: "records", records: [] });
    const records = await empty.presenter.present(empty.owner, { handle: empty.handle, mode: "records" }, { allowanceTokens: 200 });
    expect(records).toMatchObject({ status: "shown", kind: "records", complete: true, coverage: { unit: "records", startIndex: 0, endIndexExclusive: 0, total: 0 } });
    expect(JSON.parse(records.text).records).toEqual([]);
    const named = deepFreeze(JSON.parse('{"__proto__":{"polluted":true},"constructor":0,"prototype":false,"":null}') as JsonValue);
    const own = retained({ kind: "value", value: named });
    expect((await drain(own.presenter, own.owner, own.handle, "json", "", 200)).json).toBe(canonical(named));
    const proto = await own.presenter.present(own.owner, { handle: own.handle, mode: "json", pointer: "/__proto__/polluted" }, { allowanceTokens: 200 });
    expect(JSON.parse(proto.text).json).toBe("true");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("budgets and overflow", () => {
  it("reports minimum-envelope overflow honestly and progresses at the minimum it names", async () => {
    const { presenter, owner, handle } = retained({ kind: "records", records: [{ a: "x".repeat(5_000) }] });
    const tiny = await presenter.present(owner, { handle, mode: "records" }, { allowanceTokens: 20 });
    expectHonest(tiny, 20);
    expect(tiny.status).toBe("overflow");
    if (tiny.status !== "overflow") return;
    expect(tiny.minimumEstimatedTokens).toBeGreaterThan(20);
    const body = JSON.parse(tiny.text) as Record<string, unknown>;
    expect(body.records).toBeUndefined();
    expect(body).toMatchObject({ complete: false, next: null, node: { type: "array", count: 1 } });
    const enough = await presenter.present(owner, { handle, mode: "records" }, { allowanceTokens: tiny.minimumEstimatedTokens });
    expectHonest(enough, tiny.minimumEstimatedTokens);
    expect(enough.status).toBe("shown");
    for (const allowance of [0, -1, 1.5, Number.NaN, "100"]) expect(await presenter.present(owner, { handle }, { allowanceTokens: allowance as number })).toMatchObject({ status: "refused", reason: "allowance_invalid" });
  });

  it("re-reads a cursor to the same page within its generation", async () => {
    const { presenter, owner, handle } = retained({ kind: "records", records: Array.from({ length: 50 }, (_, index) => ({ index })) });
    const first = await presenter.present(owner, { handle, mode: "records" }, { allowanceTokens: 160 });
    if (first.status !== "shown") throw new Error("expected a page");
    const again = await presenter.present(owner, { handle, cursor: first.next! }, { allowanceTokens: 160 });
    const twice = await presenter.present(owner, { handle, cursor: first.next!, mode: "records", pointer: "" }, { allowanceTokens: 160 });
    const strip = (result: ModelPresentationResult) => ({ ...JSON.parse(result.text), next: null });
    expect(strip(twice)).toEqual(strip(again));
  });
});

describe("authority, scope and refusals", () => {
  it("binds handles and cursors to owner, generation, handle, mode and pointer", async () => {
    const presenter = createModelJsonPresenter();
    const owner = authority();
    const subject = deepFreeze({ kind: "records" as const, records: Array.from({ length: 40 }, (_, index) => ({ index })) });
    const { handle } = presenter.retain(owner, subject);
    const other = presenter.retain(owner, subject).handle;
    const page = await presenter.present(owner, { handle, mode: "records" }, { allowanceTokens: 160 });
    if (page.status !== "shown") throw new Error("expected a page");
    const cursor = page.next!;
    const refusal = async (request: Parameters<typeof presenter.present>[1], who = owner) => {
      const result = await presenter.present(who, request, { allowanceTokens: 500 });
      expectHonest(result, 500);
      return result.status === "refused" ? result.reason : result.status;
    };
    expect(await refusal({ handle: other, cursor })).toBe("cursor_mismatch");
    expect(await refusal({ handle, cursor, mode: "json" })).toBe("cursor_mismatch");
    expect(await refusal({ handle, cursor, pointer: "/0" })).toBe("cursor_mismatch");
    expect(await refusal({ handle, cursor: cursor.slice(0, -2) + "zz" })).toBe("unknown_cursor");
    expect(await refusal({ handle: "h" + "x".repeat(25) })).toBe("unknown_handle");
    expect(await refusal({ handle, cursor }, { owner: {}, generation: owner.generation })).toBe("foreign_owner");
    const restarted = createModelJsonPresenter();
    expect(await restarted.present(owner, { handle, cursor }, { allowanceTokens: 500 })).toMatchObject({ status: "refused", reason: "restarted" });
    const changed = { owner: owner.owner, generation: {} };
    expect(await refusal({ handle, cursor }, changed)).toBe("stale_generation");
    expect(await refusal({ handle }, changed)).toBe("stale_generation");
    expect(await refusal({ handle, cursor })).toBe("stale_generation");
    const recreated = presenter.retain(changed, subject).handle;
    expect(await refusal({ handle: recreated, cursor }, changed)).toBe("stale_generation");
    expect(await refusal({ handle: recreated }, changed)).toBe("shown");
    presenter.release(owner.owner);
    expect(await refusal({ handle: recreated }, changed)).toBe("unknown_handle");
  });

  it("refuses malformed requests, pointers and modes without reading accessors", async () => {
    const { presenter, owner, handle } = retained({ kind: "value", value: { list: [1, 2], "a/b": { "~": 3 } } });
    let reads = 0;
    const sneaky = Object.defineProperty({ handle }, "mode", { get: () => {
      reads += 1;
      return "json";
    }, enumerable: true });
    const outcome = async (request: unknown) => {
      const result = await presenter.present(owner, request as ModelPresentationRequest, { allowanceTokens: 300 });
      return result.status === "refused" ? result.reason : JSON.parse(result.text);
    };
    expect(await outcome(sneaky)).toBe("request_invalid");
    expect(reads).toBe(0);
    for (const bad of [null, "x", { handle: 1 }, { handle, mode: "rows" }, { handle, pointer: 3 }, { handle, cursor: {} }]) expect(await outcome(bad)).toBe("request_invalid");
    expect(await outcome({ handle, pointer: "list" })).toBe("pointer_invalid");
    expect(await outcome({ handle, pointer: "/a~2b" })).toBe("pointer_invalid");
    for (const pointer of ["/list/2", "/list/01", "/list/-", "/missing", "/list/0/deeper"]) expect(await outcome({ handle, pointer })).toBe("pointer_missing");
    expect((await outcome({ handle, mode: "json", pointer: "/a~1b/~0" })).json).toBe("3");
    expect(await outcome({ handle, mode: "records", pointer: "/a~1b" })).toBe("mode_not_applicable");
    expect(await outcome({ handle, mode: "records", pointer: "/list" })).toMatchObject({ records: [{ index: 0, value: 1 }, { index: 1, value: 2 }] });
    expect(await presenter.present({ owner: "x" } as unknown as ModelPresentationAuthority, { handle }, { allowanceTokens: 300 })).toMatchObject({ status: "refused", reason: "request_invalid" });
  });

  it("contains getters, Proxy traps and mutable data without leaking values or failure text", async () => {
    let calls = 0;
    const secret = "private value 7f3a";
    const getterRow = Object.freeze(Object.defineProperty({}, "token", { get: () => {
      calls += 1;
      return secret;
    }, enumerable: true }));
    const hostile = new Proxy(Object.freeze({ a: 1 }), { ownKeys: () => { throw new Error(secret); } });
    const cases: [unknown, string][] = [[getterRow, "subject_unreadable"], [hostile, "subject_unreadable"], [{ open: secret }, "subject_mutable"], [Object.freeze([Object.freeze({ fine: 1 }), { open: secret }]), "subject_mutable"]];
    for (const [value, reason] of cases) {
      const presenter = createModelJsonPresenter();
      const owner = authority();
      const { handle } = presenter.retain(owner, { kind: "value", value: value as JsonValue });
      for (const mode of ["structure", "json"] as const) {
        const result = await presenter.present(owner, { handle, mode, pointer: Array.isArray(value) ? "" : "" }, { allowanceTokens: 2_000 });
        expect(result).toMatchObject({ status: "refused", reason });
        expect(result.text).not.toContain(secret);
      }
    }
    expect(calls).toBe(0);
    const presenter = createModelJsonPresenter();
    expect(() => presenter.retain(authority(), { kind: "records", records: [{ a: 1 }] })).toThrow("model_presentation.invalid_subject");
    expect(() => presenter.retain({} as ModelPresentationAuthority, { kind: "value", value: 1 })).toThrow("model_presentation.invalid_authority");
  });

  it("stops with cancelled and issues no cursor when the signal aborts", async () => {
    const rows = Array.from({ length: 10_002 }, (_, index) => ({ index, text: `row ${index}` }));
    const { presenter, owner, handle } = retained({ kind: "records", records: rows });
    const before = new AbortController();
    before.abort();
    expect(await presenter.present(owner, { handle }, { allowanceTokens: 500 }, before.signal)).toMatchObject({ status: "refused", reason: "cancelled" });
    const during = new AbortController();
    const pending = presenter.present(owner, { handle, mode: "json" }, { allowanceTokens: 500 }, during.signal);
    during.abort();
    expect(await pending).toMatchObject({ status: "refused", reason: "cancelled" });
    const after = await presenter.present(owner, { handle, mode: "json" }, { allowanceTokens: 500 });
    expect(after.status).toBe("shown");
  });
});
