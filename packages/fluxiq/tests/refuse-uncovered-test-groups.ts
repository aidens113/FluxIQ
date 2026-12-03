import { readFileSync } from "node:fs";
import path from "node:path";
import { listTestFiles } from "./list-test-files.ts";
import { hasRealSqlMarker } from "./test-groups.ts";
import { vitestFilters } from "./vitest-filters.ts";

type Group = "parallel" | "real-sql";

/** Mirrors vitest's own file filter: a case-insensitive substring of the root-relative path. */
function selects(file: string, filters: readonly string[], root: string): boolean {
  if (filters.length === 0) return true;
  const lower = file.toLowerCase();
  return filters.some((raw) => {
    const filter = (path.isAbsolute(raw) ? path.relative(root, raw) : raw).split(path.sep).join("/").replace(/^\.\//u, "");
    return lower.includes(filter.toLowerCase());
  });
}

/**
 * Throws when this vitest run would leave out, or run beside the rest, a real-SQL
 * file its filters matched, so no run reports success on a partial selection:
 *
 * - with no group (a plain `vitest run <filters>`), a selection of files of both
 *   groups is refused, because it would run them together at full concurrency
 *   (`test-groups.ts`); one file, or files of a single group, just runs;
 * - with a group, a selection that includes files of a group the run is not covering
 *   is refused. `scripts/vitest-groups.mjs` names every group it runs in
 *   `FLUXIQ_TEST_GROUPS`, so its one-group-at-a-time runs are covered together.
 *
 * `related` and `list` choose files without filters, so they are not judged.
 */
export function refuseUncoveredTestGroups({ env, root, argv }: { env: Record<string, string | undefined>; root: string; argv: readonly string[] }): void {
  const filters = vitestFilters(argv);
  if (filters === undefined) return;
  const group = env.FLUXIQ_TEST_GROUP || undefined;
  const covered: string[] = (env.FLUXIQ_TEST_GROUPS || "").split(",").filter(Boolean);
  if (group !== undefined && !covered.includes(group)) covered.push(group);
  const present = new Set<Group>();
  for (const file of listTestFiles(root)) {
    if (selects(file, filters, root)) present.add(hasRealSqlMarker(readFileSync(path.join(root, file), "utf8")) ? "real-sql" : "parallel");
  }
  const command = `node ../../scripts/vitest-groups.mjs --groups=parallel,real-sql${filters.length > 0 ? ` ${filters.join(" ")}` : ""}`;
  if (covered.length === 0) {
    if (present.size < 2) return;
    throw new Error(`This vitest run selects test files of both groups (real-SQL and the rest) with no group, so they would run together at full concurrency. Run it as: ${command}`);
  }
  const left = [...present].filter((name) => !covered.includes(name));
  if (left.length > 0) {
    throw new Error(`This vitest run covers only the ${covered.join(", ")} group but selects ${left.join(", ")} test files too, which it would leave out while reporting success. Run every group: ${command}`);
  }
}
