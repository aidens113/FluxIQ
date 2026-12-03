// Unit tests for the bounds-register rule, over a hand-built ctx with in-memory
// files: no git, no filesystem. Each counted form, the word splitting, each
// finding kind, the JSX skip and the test-file skip.

import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { run } from "../bounds-register/bounds-register.rule.mjs";
import { scanBounds, wordsOf, isBoundName } from "../bounds-register/scan.mjs";

const REGISTER = "register.json";

function makeCtx(files, entries = {}, boundsRegister = { paths: ["src/", "packages/*/src/"], register: REGISTER }) {
  const all = { ...files, [REGISTER]: JSON.stringify({ entries }) };
  const astCache = new Map();
  return {
    ts,
    CONFIG: { testRootDirNames: ["tests", "e2e"], boundsRegister },
    scriptFiles: Object.keys(files),
    isTestFile: (file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file),
    normalize: (file) => file,
    read: (file) => {
      if (!(file in all)) throw new Error("ENOENT");
      return all[file];
    },
    parse: (file) => {
      if (!astCache.has(file)) astCache.set(file, ts.createSourceFile(file, files[file], ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
      return astCache.get(file);
    }
  };
}

const scan = (source, tsx = false) => scanBounds(ts, ts.createSourceFile(tsx ? "a.tsx" : "a.ts", source, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
const keys = (source, tsx) => scan(source, tsx).map((bound) => `${bound.form}:${bound.key}`);

test("words split like web-vocabulary: CAPTURE_X and DOMAIN are not bounds", () => {
  assert.deepEqual(wordsOf("MAX_ROWS"), ["max", "rows"]);
  assert.deepEqual(wordsOf("maxPageSize"), ["max", "page", "size"]);
  assert.equal(isBoundName("CAPTURE_X"), false);
  assert.equal(isBoundName("DOMAIN"), false);
  assert.equal(isBoundName("minutes"), false);
  assert.equal(isBoundName("rowLimits"), true);
  assert.equal(isBoundName("DEFAULT_CAPS"), true);
  assert.equal(isBoundName("CAP"), true);
  assert.deepEqual(keys("const CAPTURE_X = 5; const DOMAIN = 3;"), []);
});

test("form a: a declaration at any scope with a numeric initializer", () => {
  assert.deepEqual(keys("const MAX_ROWS = 200;\nfunction f() { let retainedCount = 2 * 1024; var minValue = -1; }"), ["a:MAX_ROWS", "a:retainedCount", "a:minValue"]);
  assert.deepEqual(keys("const MAX_ROWS = BASE;\nconst limit = compute(5);\nconst cap = '5';"), []);
  assert.deepEqual(keys("const MAX_A = (BASE.size * 2) as number;\nconst MAX_B = 1 << SHIFT satisfies number;"), ["a:MAX_A", "a:MAX_B"]);
});

test("form b: a class property is keyed by class and name", () => {
  assert.deepEqual(keys("class Cache { private readonly maxAge = 30; static keepCount = 4; other = 5; limit = LIMIT; }"), ["b:Cache.maxAge", "b:Cache.keepCount"]);
});

test("form c: own bound name, or any depth inside a bound-named initializer", () => {
  assert.deepEqual(keys("const o = { maxItems: 5, other: 6, nested: { limit: 3 } };"), ["c:maxItems", "c:limit"]);
  assert.deepEqual(keys("const LIMITS = Object.freeze({ pageSize: 50, deep: { rows: [{ n: 1 }] }, text: 'x' });"), ["c:LIMITS.pageSize", "c:LIMITS.deep.rows.0.n"]);
  assert.deepEqual(keys("class A { readonly limits = { rows: 9 }; }"), ["c:A.limits.rows"]);
  assert.deepEqual(keys("const other = { pageSize: 50 };"), []);
});

test("form c skips object literals inside JSX attributes", () => {
  assert.deepEqual(keys("const v = <div style={{ maxHeight: 200 }} />;", true), []);
  assert.deepEqual(keys("const v = <div>{[{ maxHeight: 200 }]}</div>;", true), ["c:maxHeight"]);
});

test("form d: parameter and destructuring defaults", () => {
  assert.deepEqual(keys("function f(limit = 10, other = 5, { maxRows = 3, name = 1 } = {}) {}\nconst g = (cap = 2 + 1) => cap;"), ["d:limit", "d:maxRows", "d:cap"]);
  assert.deepEqual(keys("const { limit = 5 } = options;"), ["d:limit"]);
  assert.deepEqual(keys("const { limit: lim = 5 } = options;"), ["d:limit"]);
});

test("form e: a number standing in for an absent bound", () => {
  assert.deepEqual(keys("const steps = Math.max(1, options.maxSteps ?? 250); f(Number(limit || 100)); g(x.budget! ?? (2 * MB));"), ["e:maxSteps", "e:limit", "e:budget"]);
  assert.deepEqual(keys("a(o.maxSteps ?? 0); b(o.maxSteps ?? DEFAULT); c(o.count ?? 5); d(o.limit ?? '5');"), []);
});

test("the same key twice is one entry at its first line", () => {
  const found = scan("const a = 1;\nfunction f() {\n  const MAX = 1;\n}\nfunction g() {\n  const MAX = 2;\n}");
  assert.deepEqual(found, [{ line: 3, key: "MAX", form: "a" }]);
});

const ENTRY = { class: "wire", reason: "the frame size" };
const SOURCE = "\nconst MAX_ROWS = 200;\n";

test("an unregistered bound fails, with path and line", () => {
  const findings = run(makeCtx({ "src/a.ts": SOURCE }));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "fail");
  assert.equal(findings[0].ratchet, false);
  assert.equal(findings[0].line, 2);
  assert.match(findings[0].message, /^src\/a\.ts:2: the fixed numeric bound MAX_ROWS/);
});

test("a registered bound passes", () => {
  assert.deepEqual(run(makeCtx({ "src/a.ts": SOURCE }, { "src/a.ts": { MAX_ROWS: ENTRY } })), []);
});

test("an entry of class cuts fails and says to remove it at its root", () => {
  const findings = run(makeCtx({ "src/a.ts": SOURCE }, { "src/a.ts": { MAX_ROWS: { class: "cuts", reason: "drops old rows" } } }));
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /class "cuts"[\s\S]*removed at its root[\s\S]*owner/);
});

test("an unknown class or an empty reason fails", () => {
  for (const entry of [{ class: "bogus", reason: "x" }, { class: "wire", reason: "  " }, { class: "wire" }]) {
    const findings = run(makeCtx({ "src/a.ts": SOURCE }, { "src/a.ts": { MAX_ROWS: entry } }));
    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /needs a "class"/);
  }
});

test("a stale key and a stale path fail", () => {
  const stale = run(makeCtx({ "src/a.ts": SOURCE }, { "src/a.ts": { MAX_ROWS: ENTRY, OLD_LIMIT: ENTRY }, "src/gone.ts": { X_LIMIT: ENTRY } }));
  assert.equal(stale.length, 2);
  assert.match(stale[0].message, /OLD_LIMIT for src\/a\.ts is stale/);
  assert.match(stale[1].message, /src\/gone\.ts are stale/);
});

test("test files, test roots and paths outside the config are skipped, and a test-file entry is stale", () => {
  const files = { "src/a.test.ts": SOURCE, "src/tests/b.ts": SOURCE, "other/c.ts": SOURCE, "packages/x/src/d.ts": SOURCE, "packages/x/y/e.ts": SOURCE };
  const findings = run(makeCtx(files));
  assert.deepEqual(findings.map((finding) => finding.path), ["packages/x/src/d.ts"]);
  assert.equal(run(makeCtx(files, { "src/a.test.ts": { MAX_ROWS: ENTRY }, "packages/x/src/d.ts": { MAX_ROWS: ENTRY } })).length, 1);
});

test("without a boundsRegister key the rule returns nothing; an unreadable register fails", () => {
  const ctx = makeCtx({ "src/a.ts": SOURCE });
  ctx.CONFIG.boundsRegister = undefined;
  assert.deepEqual(run(ctx), []);
  const findings = run(makeCtx({ "src/a.ts": SOURCE }, {}, { paths: ["src/"], register: "missing.json" }));
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /could not be read/);
});
