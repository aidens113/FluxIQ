// Where a proven Flow's apply can be reached from: only an answer-first attempt's ending calls it.
// The candidate and project builds that once ran beside it are gone (t1114 B8b), so the service's
// build runs the answer-first attempt and nothing else.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANSWER_FIRST = path.resolve(HERE, "../..");
const AUTOMATION_SERVICE = path.resolve(ANSWER_FIRST, "../..");

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "tests" ? [] : await sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  }));
  return nested.flat();
}

describe("who reaches a proven Flow's apply", () => {
  it("only the attempt's ending, and the service reaches that through the attempt's recording", async () => {
    // Read every file at once: one after another, the ~800 reads ran past the test's time under load (t885).
    const files = (await sourceFiles(AUTOMATION_SERVICE)).filter((file) => !file.startsWith(path.join(ANSWER_FIRST, "apply-proven")));
    const texts = await Promise.all(files.map((file) => readFile(file, "utf8")));
    const callers = files.filter((_, index) => texts[index]!.includes("automationStudioAnswerFirstApplyProven")).map((file) => path.relative(ANSWER_FIRST, file).split(path.sep).join("/"));
    expect(callers).toEqual(["attempt/ending.ts"]);
    const service = await readFile(path.join(AUTOMATION_SERVICE, "service.ts"), "utf8");
    expect(service.match(/runAutomationStudioAnswerFirstAttempt\(/gu)).toHaveLength(1);
    // Since t1114 the attempt runs inside its recording (`../../flow-recordings/attempt.ts`), whose callback is the one call.
    expect(service).toMatch(/return await \(await import\("\.\/service\/flow-recordings\/index\.ts"\)\)\.automationStudioFlowRecordingAttempt\([^\n]*?async \(offline, identify\) => \(await import\("\.\/service\/answer-first\/index\.ts"\)\)\.runAutomationStudioAnswerFirstAttempt\(/u);
  });
});
