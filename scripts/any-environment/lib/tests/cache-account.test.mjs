// What the harness reports of a run's prompt cache, read from what the run recorded (`../cache-account.mjs`). The steps
// here are written by the test in the engine's own shape; no live run's files are copied in.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cacheLine, cacheMisses, recordedCache } from "../cache-account.mjs";

function runFolder(steps) {
  const directory = mkdtempSync(path.join(tmpdir(), "any-environment-cache-"));
  for (const [name, meta] of Object.entries(steps)) {
    mkdirSync(path.join(directory, "steps", name), { recursive: true });
    writeFileSync(path.join(directory, "steps", name, "meta.json"), JSON.stringify(meta));
  }
  return directory;
}

test("a call's cache figures are its reply's read and its own step's write, the newest step of its request", (t) => {
  const directory = runFolder({
    "0002-decide": { requestId: "r1", usage: { cacheHitInputTokens: 0, cacheWriteInputTokens: 900 } },
    "0004-decide": { requestId: "r2", usage: { cacheHitInputTokens: 16439, cacheWriteInputTokens: 813 } },
    "0005-decide": { requestId: "r2", usage: { cacheHitInputTokens: 16439, cacheWriteInputTokens: 40 } }
  });
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.deepEqual(recordedCache(directory, "r2", { cacheHitInputTokens: 16439 }), { read: 16439, written: 40 });
  assert.deepEqual(recordedCache(directory, "r1", {}), { read: 0, written: 900 });
  // A provider that says nothing of a cache, and no step: nothing to report.
  assert.equal(recordedCache(directory, "r9", { inputTokens: 10 }), undefined);
  assert.equal(recordedCache(path.join(directory, "none"), undefined, undefined), undefined);
});

test("a decision that reads back nothing of what the decision before it wrote is named, and nothing else is", () => {
  const calls = [
    { n: 1, kind: "instruction", cache: { read: 0, written: 2000 } },
    { n: 2, kind: "decision", cache: { read: 0, written: 16439 } },
    { n: 3, kind: "decision", cache: { read: 0, written: 17252 } },
    { n: 4, kind: "decision", cache: { read: 17252, written: 0 } },
    { n: 5, kind: "judge", cache: { read: 0, written: 3000 } },
    { n: 6, kind: "decision", cache: { read: 17252, written: 154 } }
  ];
  assert.deepEqual(cacheMisses(calls), ["Model call 3 read nothing from the prompt cache, though call 2 before it wrote 16439 tokens to it; it wrote 17252 again."]);
  assert.equal(cacheLine(calls), "1 (instruction): 0/2000, 2: 0/16439, 3: 0/17252, 4: 17252/0, 5 (judge): 0/3000, 6: 17252/154");
  // The simulated model's calls carry no figures: no line and no miss.
  assert.equal(cacheLine([{ n: 1, kind: "decision" }]), undefined);
  assert.deepEqual(cacheMisses([{ n: 1, kind: "decision" }, { n: 2, kind: "decision" }]), []);
});
