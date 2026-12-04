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
  assert.deepEqual(keys("const other = { rows: 50 };"), []);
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
  assert.deepEqual(found, [{ line: 3, key: "MAX", form: "a", words: ["max"] }]);
});

test("t1131 finding 16: the words that end or cut are bound words, in singular and plural", () => {
  assert.deepEqual(keys("const DEFAULT_STEPS = 6; const REFUSED_ROUNDS_BEFORE_SETUP = 3; const PENDING_ASK_WINDOW = 50; const LISTED_FLOWS = 8;"), ["a:DEFAULT_STEPS", "a:REFUSED_ROUNDS_BEFORE_SETUP", "a:PENDING_ASK_WINDOW", "a:LISTED_FLOWS"]);
  assert.deepEqual(keys("const ASK_TIMEOUT_MS = 300_000; const RESULT_DEADLINE_MS = 9; const RECENT_RUN_ROWS = 5; const retries = 3; const RETRY_PAUSE_MS = 2;"), ["a:ASK_TIMEOUT_MS", "a:RESULT_DEADLINE_MS", "a:RECENT_RUN_ROWS", "a:retries", "a:RETRY_PAUSE_MS"]);
  assert.deepEqual(keys("const process = 9; const status = 5; const address = 7;"), []);
});

test("t1131 finding 16: count, size and length are bound words only in constants", () => {
  assert.deepEqual(keys("const TITLE_LENGTH = 80; class A { queueSize = 9; }"), ["a:TITLE_LENGTH", "b:A.queueSize"]);
  assert.deepEqual(keys("const o = { size: 5, count: 3 }; function f(length = 4, size = 2) {}"), []);
});

test("t1131 finding 16: under an ends word a literal 0 or 1 is a counter; a limit word still counts it", () => {
  assert.deepEqual(keys("let attempt = 0; let steps = 1; const o = { attempts: 1, pass: 0 }; for (let page = 1; page < 9; page += 1) {}"), []);
  assert.deepEqual(keys("const MAX_ATTEMPTS = 1; const o = { retries: 3 }; let count = 0;"), ["a:MAX_ATTEMPTS", "c:retries"]);
});

test("t1131 finding 16: an object under an ends word is data, under a limit word it is read whole", () => {
  assert.deepEqual(keys("const page = { total: 30 }; const steps = { a: 4 };"), []);
  assert.deepEqual(keys("const LIMITS = { rows: 30 };"), ["c:LIMITS.rows"]);
});

test("t1131 finding 16: .slice(0, n), .slice(-n) and .slice(n) kept or returned are found, keyed by function", () => {
  assert.deepEqual(keys("function keep(list) { return list.slice(-100); }"), ["f:keep:slice:-100"]);
  assert.deepEqual(keys("class S { add(x) { this.items = [...this.items, x].slice(0, 500); } }"), ["f:S.add:slice:500"]);
  assert.deepEqual(keys("const tail = (a) => { const rest = a.slice(2); return rest; };"), ["f:tail:slice:from:2"]);
  assert.deepEqual(keys("function g(a) { return a.slice(0, 1) + a.slice(1) + a.slice(0, n); }"), []);
});

test("t1131 finding 16: a slice cut inside a template literal of a message is found, one that formats a string or is logged is not", () => {
  assert.deepEqual(keys("function f(x) { const id = createHash('sha256').update(x).digest('hex').slice(0, 16); return id; }"), []);
  assert.deepEqual(keys("function f() { return Date.now().toString(36).slice(2) + new Date().toISOString().slice(0, 10) + contentHash.slice(0, 8); }"), []);
  assert.deepEqual(keys("function f(list) { return `first: ${list.slice(0, 3).join(', ')}`; }"), ["f:f:slice:3"]);
  assert.deepEqual(keys("function f(text) { return `The step ${text.slice(0, 60)} is refused`; }"), ["f:f:slice:60"]);
  assert.deepEqual(keys("function f(x) { return `id ${x.hash.slice(0, 12)} ${x.id.slice(0, 1)}`; }"), []);
  assert.deepEqual(keys("function f(list) { console.log(list.slice(0, 5)); }"), []);
});

test("t1131 finding 16: splice, Math.min and length guards", () => {
  assert.deepEqual(keys("function trim(a) { a.splice(0, a.length - 50); a.splice(1); }"), ["g:trim:splice:50"]);
  assert.deepEqual(keys("function size(x) { return Math.min(x, 64) + Math.min(x, 1); }"), ["h:size:min:64"]);
  assert.deepEqual(keys("function a(l) { if (l.length > 200) throw new Error('long'); }"), ["i:a:length:200"]);
  assert.deepEqual(keys("function b(l) { while (l.size >= 10) { l.delete(first); } if (3 < l.length) { l.shift(); } }"), ["i:b:size:10", "i:b:length:3"]);
  assert.deepEqual(keys("function c(rows) { const out = []; for (const r of rows) { if (out.length >= 25) return out; out.push(r); } return out; }"), ["i:c:length:25"]);
  assert.deepEqual(keys("function d(l) { if (l.length > 200) { return false; } if (l.length > 1) { l.pop(); } }"), []);
});

test("t1131 finding 16: inline forms are not found in JSX", () => {
  assert.deepEqual(keys("const v = <ul>{items.slice(0, 5).map((i) => <li>{i}</li>)}</ul>;", true), []);
});

test("t1131 finding 16: a function that only returns a bound number is found", () => {
  assert.deepEqual(keys("function maxRows() { return 200; }\nconst limit = () => 5;\nclass C { cap() { return 7; } other() { return 3; } }"), ["j:maxRows()", "j:limit()", "j:C.cap()"]);
});

test("t1131 finding 17: Infinity and Number.MAX_SAFE_INTEGER handed to a bound name are found as form k", () => {
  assert.deepEqual(keys("const EVIDENCE_LIMIT = Number.MAX_SAFE_INTEGER; class O { limit = Infinity; } const o = { maxItems: Number.MAX_VALUE }; function f(cap = Infinity) {} g(x.budget ?? Infinity); this.maxRows = Infinity;"),
    ["k:EVIDENCE_LIMIT", "k:O.limit", "k:maxItems", "k:cap", "k:budget", "k:maxRows"]);
  assert.deepEqual(keys("const other = Infinity; const MAX_A = 5;"), ["a:MAX_A"]);
});

test("t1131 finding 17: an unregistered stand-in for no count says to make the count optional", () => {
  const findings = run(makeCtx({ "src/a.ts": "const MAX_ROWS = Number.MAX_SAFE_INTEGER;\n" }));
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /Make the count optional/);
  assert.deepEqual(run(makeCtx({ "src/a.ts": "const MAX_ROWS = Infinity;\n" }, { "src/a.ts": { MAX_ROWS: { class: "numeric", reason: "a running minimum" } } })), []);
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
