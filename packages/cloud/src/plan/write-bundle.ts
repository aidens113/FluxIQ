import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CloudPlan, PlannedInsertion } from "./types.ts";

/**
 * Writes the plan's bundle into `directory` (the plan's own bundleDir for
 * `up`, any folder for `render`). A folder holding an earlier bundle (it has
 * deployment.json) is replaced; any other non-empty folder is refused, so a
 * mistyped --out never deletes someone's files. The deploy/ files are copied
 * from the Core checkout, unchanged but for the plan's insertions; a missing
 * file, or an insertion's missing anchor, is an error naming it.
 * Answers the written paths, bundle-relative.
 */
export async function writeBundle(plan: CloudPlan, directory: string): Promise<string[]> {
  for (const file of Object.values(plan.files)) {
    if (!("copyFrom" in file)) continue;
    try { await readFile(file.copyFrom); }
    catch { throw new Error(`${file.copyFrom} is missing: source.root must be a FluxIQ Core checkout with deploy/.`); }
  }
  const existing: string[] = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [] as string[];
    throw error;
  });
  if (existing.length > 0) {
    if (!existing.includes("deployment.json")) throw new Error(`${directory} is not empty and holds no earlier bundle; choose an empty folder.`);
    await rm(directory, { recursive: true, force: true });
  }
  for (const [relative, file] of Object.entries(plan.files)) {
    const target = path.join(directory, relative);
    await mkdir(path.dirname(target), { recursive: true });
    if (!("copyFrom" in file)) await writeFile(target, file.content, "utf8");
    else if (file.insertions === undefined) await copyFile(file.copyFrom, target);
    else await writeFile(target, insert(await readFile(file.copyFrom, "utf8"), file.insertions, file.copyFrom), "utf8");
  }
  return Object.keys(plan.files);
}

/** Adds each insertion's lines after or before its anchor line, keeping the file's own line endings. */
function insert(text: string, insertions: readonly PlannedInsertion[], source: string): string {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/u);
  for (const insertion of insertions) {
    if (insertion.unlessPresent !== undefined && lines.some((line) => line.includes(insertion.unlessPresent ?? ""))) continue;
    const at = lines.findIndex((line) => line.trim() === insertion.anchor);
    if (at === -1) throw new Error(`${source} has no line "${insertion.anchor}" to add the deployment's lines ${insertion.position}; it is not the file this version of @fluxiq/cloud plans for.`);
    lines.splice(insertion.position === "after" ? at + 1 : at, 0, ...insertion.lines);
  }
  return lines.join(newline);
}
