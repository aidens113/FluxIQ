// Unit tests for the text-encoding rule. The rule reaches the repository only
// through ctx, so these build a fake ctx over in-memory files.
//
// Every corrupted input is built from escape sequences or by re-encoding at
// run time, never typed, so this file is plain ASCII where it matters and
// passes the rule it tests.

import test from "node:test";
import assert from "node:assert/strict";
import { run } from "../text-encoding.rule.mjs";

// Bytes 0x80-0x9F that cp1252 maps to something other than the same code point.
const CP1252 = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡",
  0x88: "ˆ", 0x89: "‰", 0x8A: "Š", 0x8B: "‹", 0x8C: "Œ", 0x8E: "Ž",
  0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—",
  0x98: "˜", 0x99: "™", 0x9A: "š", 0x9B: "›", 0x9C: "œ", 0x9E: "ž", 0x9F: "Ÿ"
};

// What a shell redirect does: read the UTF-8 bytes as cp1252, write them as UTF-8 again.
const corrupt = (text, times) => {
  let current = text;
  for (let round = 0; round < times; round += 1) {
    current = [...Buffer.from(current, "utf8")].map((byte) => CP1252[byte] ?? String.fromCharCode(byte)).join("");
  }
  return current;
};

const makeCtx = (files) => ({
  files: Object.keys(files),
  read: (file) => files[file],
  normalize: (file) => file.replaceAll("\\", "/")
});

const findings = (files) => run(makeCtx(files));

const CHARACTERS = { "middle dot": "·", ellipsis: "…", "em dash": "—", pound: "£", times: "×" };

for (const [name, character] of Object.entries(CHARACTERS)) {
  for (const times of [2, 3]) {
    test(`${name} encoded ${times - 1} extra time(s) is found`, () => {
      const corrupted = corrupt(`a ${character} b`, times);
      assert.notEqual(corrupted, `a ${character} b`);
      const result = findings({ "src/a.ts": `const x = 1;\nconst y = "${corrupted}";\n` });
      assert.equal(result.length, 1);
      assert.equal(result[0].line, 2);
      assert.equal(result[0].path, "src/a.ts");
      assert.equal(result[0].severity, "fail");
      assert.equal(result[0].ratchet, false);
    });
  }
}

test("a single re-encoding of each character is found", () => {
  // Re-encoding once turns the UTF-8 bytes into code points; for these characters that is the flagged shape.
  for (const character of Object.values(CHARACTERS)) {
    assert.equal(findings({ "a.md": corrupt(`x${character}y`, 1) }).length, 1, `U+${character.codePointAt(0).toString(16)}`);
  }
});

test("the cp1252 euro-sign start of a three-byte character is found", () => {
  assert.equal(findings({ "a.md": `x ${String.fromCharCode(0xE2, 0x20AC, 0xA6)} y` }).length, 1);
  assert.equal(findings({ "a.md": `x ${String.fromCharCode(0xE2, 0x201A, 0xAC)} y` }).length, 1);
});

test("the message names the file and line and how to fix it", () => {
  const [finding] = findings({ "docs/n.md": `ok\n${corrupt("—", 1)}` });
  assert.match(finding.message, /docs\/n\.md:2/);
  assert.match(finding.message, /git log -p/);
  assert.match(finding.message, /Set-Content/);
});

test("real text is not flagged", () => {
  const real = [
    "· … — £ × é ã Ã ü ñ",
    "你好 \u{1F600}",
    "NAÃO ÃO Â alone",
    "ÃA and ÂB"
  ].join("\n");
  assert.deepEqual(findings({ "a.ts": real }), []);
});

test("escaped text is plain ASCII and is not flagged", () => {
  assert.deepEqual(findings({ "a.ts": 'const s = "\\u00C3\\u201A \\u00E2\\u20AC\\u201D";' }), []);
});

test("a binary or unlisted extension is not read", () => {
  assert.deepEqual(findings({ "a.png": corrupt("—", 1), "a.lock": corrupt("—", 1) }), []);
});

test("every corrupted line is reported", () => {
  const bad = corrupt("·", 1);
  const result = findings({ "a.json": `${bad}\nfine\n${bad}\n` });
  assert.deepEqual(result.map((finding) => finding.line), [1, 3]);
});
