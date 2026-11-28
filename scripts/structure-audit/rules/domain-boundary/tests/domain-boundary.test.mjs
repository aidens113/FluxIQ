import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { run as wording, id as wordingId } from "../wording.rule.mjs";
import { run as addresses, id as addressId } from "../addresses.rule.mjs";
import { run as punctuation } from "../punctuation.rule.mjs";
import { applyRatchet, planBaselineAdoption, planBaselineUpdate } from "../../../baseline.mjs";

const ROOT = "packages/fluxiq/src/runtime";
const UI = "packages/ui-components/src";
const sourcePath = `${ROOT}/feature/words.ts`;
function context(files, extra = {}) {
  return { ts, scriptFiles: Object.keys(files), normalize: (file) => file.replaceAll("\\", "/"),
    isTestFile: (file) => /\.(test|spec)\.[cm]?[jt]sx?$/u.test(file),
    CONFIG: { domainWordingPaths: [ROOT, UI], automationAddressPaths: [ROOT],
      humanWordingPaths: [`${ROOT}/feature`, UI], testRootDirNames: ["tests", "e2e"], ...extra },
    parse: (file) => ts.createSourceFile(file, files[file], ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) };
}
const scan = (run, source, file = sourcePath, extra) => run(context({ [file]: source }, extra));

test("web sentences and tool ids in ordinary/escaped/template text are hard failures", () => {
  for (const source of [
    'const text = "Waiting for the page to finish loading";',
    'const text = "Read the site";',
    'const text = "web.dom.capture_snapshot";',
    'const definition = { id: "web.dom.capture_snapshot" };',
    'const text = "the " + "page";',
    'const text = { "web.dom.capture_snapshot": "Reading" };',
    'const text = words["web.inspect_current_page"];',
    'const text = "the p\\u0061ge";',
    'const text = "the " + "page";',
    'const text = `Read the ${name} page; next page`;',
    'const text = `Inspect ${"the page"}`;'
  ]) {
    const [hit] = scan(wording, source);
    assert.ok(hit, source);
    assert.equal(hit.severity, "fail");
    assert.equal(hit.ratchet, true);
  }
});

test("UI strings count, while generic pagination, DOM rendering tokens, imports and comments do not", () => {
  assert.equal(scan(wording, 'const text = "Reading the page";', `${UI}/chat/words.ts`).length, 1);
  assert.equal(scan(wording, 'const text = "Reading the page";', `${UI}/chat/innocent-file.ts`).length, 1);
  for (const source of [
    'const text = "Page 2 of 4"; const n = "Create a project"; const label = "Next page";',
    'const el = createElement("iframe"); el.setAttribute("class", "page website");',
    'const el = { className: "next page", style: "--label: the page" };',
    'const el = document.querySelector(".next page");',
    'sheet.replaceSync(`.next-page { content: "the page"; }`);',
    'import words from "./the page"; export * from "./next page";',
    'const words = import("./the page"); const other = require("./the site");',
    '// Read the page\n/* next page */ const text = "Working";',
    'type Kind = "web.dom.capture_snapshot";'
  ]) assert.equal(scan(wording, source).length, 0, source);
});

test("test roots and test/spec descriptions are excluded, similarly named production files remain checked", () => {
  const source = 'const text = "Read the page";';
  for (const file of [`${ROOT}/tests/fixture.ts`, `${ROOT}/e2e/fixture.ts`, `${ROOT}/feature.test.ts`, `${ROOT}/feature.spec.ts`]) {
    assert.equal(scan(wording, source, file).length, 0);
  }
  assert.equal(scan(wording, source, `${ROOT}/feature/test-mode.ts`).length, 1);
});

test("URL constructors and parsers include global member, escaped property and import/static aliases", () => {
  for (const source of [
    'const value = new URL(target);', 'const valid = URL.canParse(target);', 'const value = URL.parse(target);',
    'const value = new globalThis.URL(target);', 'const value = new globalThis["U\\u0052L"](target);',
    'import { URL as Address } from "node:url"; const value = new Address(target);',
    'const Address = URL; const value = new Address(target);',
    'const valid = globalThis["URL"]["canParse"](target);'
  ]) assert.equal(scan(addresses, source).length, 1, source);
});

test("server URLs, provider/network owners and UI DOM usage remain valid through owner scopes", () => {
  const source = 'const address = new URL(endpoint);';
  for (const file of ["packages/fluxiq/src/server/endpoint.ts", "packages/fluxiq/src/client-gateway/address.ts",
    "packages/fluxiq/src/models/provider/address.ts", "packages/fluxiq/src/network/address.ts", `${UI}/link.ts`]) {
    assert.equal(scan(addresses, source, file).length, 0);
  }
  assert.equal(scan(addresses, source, `${ROOT}/deployment.ts`, {
    automationAddressExceptions: [{ path: `${ROOT}/deployment.ts`, reason: "Validates deployment hook endpoint." }]
  }).length, 0);
  assert.equal(scan(addresses, source, `${ROOT}/deployment-copy.ts`, {
    automationAddressExceptions: [{ path: `${ROOT}/deployment.ts`, reason: "Validates deployment hook endpoint." }]
  }).length, 1);
  assert.equal(scan(addresses, '// new URL(target)\nconst text = "URL.canParse(target)";').length, 0);
});

test("em dash rule checks decoded prose only in explicit human wording owners", () => {
  assert.equal(scan(punctuation, 'const text = "Working\\u2014please wait";').length, 1);
  assert.equal(scan(punctuation, 'const text = `Working—${name}`;').length, 1);
  assert.equal(scan(punctuation, 'const text = "Working—please wait";', `${ROOT}/internal/hash.ts`).length, 0);
  for (const source of ['// Words—words\nconst a = 1;', 'const x = { className: "word—word" };',
    'const x = document.querySelector("[data-key=word—word]");', 'import x from "./word—word";',
    'const x = new RegExp("[:—-]");', 'const x = text.replaceAll("—", ":");',
    'const x = text.split("—");', 'sheet.replaceSync(`.status { content: "Wait—working"; }`);']) {
    assert.equal(scan(punctuation, source).length, 0, source);
  }
});

test("fingerprints survive line changes but a replacement literal is a new failing finding", () => {
  const source = 'const text = "Read the page";';
  const old = scan(wording, source);
  assert.equal(old[0].key, scan(wording, `\n\n${source}`)[0].key);
  const baseline = { rules: { [wordingId]: { [old[0].key]: 1 } } };
  const repeat = scan(wording, source + source.replace("const text", "const other"));
  assert.equal(repeat[0].value, 2);
  const replacement = scan(wording, 'const text = "Read the next page";').map((hit) => ({ ...hit, rule: wordingId }));
  assert.equal(applyRatchet(replacement, baseline).failures.length, 1);
});

test("initial adoption is one-time; update refuses new fingerprints and never grows baseline", () => {
  const findings = scan(addresses, 'const value = new URL(target);').map((hit) => ({ ...hit, rule: addressId }));
  const adopted = planBaselineAdoption(findings, { rules: {} }, {}, addressId);
  assert.equal(adopted.refused, null);
  assert.ok(planBaselineAdoption(findings, adopted.baseline, {}, addressId).refused);
  const added = scan(addresses, 'const value = new URL(other);').map((hit) => ({ ...hit, rule: addressId }));
  const update = planBaselineUpdate(added, adopted.baseline, {}, [addressId]);
  assert.equal(update.blocked.length, 1);
  assert.equal(Object.keys(update.baseline.rules[addressId] ?? {}).length, 0);
});

