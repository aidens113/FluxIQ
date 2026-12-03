import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { REAL_SQL_MAX_WORKERS, REAL_SQL_TEST_TIMEOUT_MS } from "../../../packages/fluxiq/tests/test-groups.ts";
import { webTestGroupOptions } from "../vitest-test-groups.ts";

// Guards `../vitest-test-groups.ts` and its use in `../vitest.config.ts`: the web tests run in Core's
// real-SQL test groups with Core's guard (docs/architecture/code-structure.md, Test groups; t1121).
const MARKED = "src/app/api/platform/v1/environments/server/tests/environment-routes.test.ts";
const BASE_EXCLUDE = ["e2e/**", "**/node_modules/**", "**/dist/**"];

describe("the web test groups", () => {
  it("run Core's real-SQL guard before every file, in every group and in a plain run", () => {
    const guard = fileURLToPath(new URL("../../../packages/fluxiq/tests/real-sql-guard.ts", import.meta.url));
    expect(existsSync(guard)).toBe(true);
    for (const group of [undefined, "parallel", "real-sql"]) expect(webTestGroupOptions(group).setupFiles).toEqual([guard]);
    expect(webTestGroupOptions(undefined)).toEqual({ exclude: BASE_EXCLUDE, setupFiles: [guard] });
  });

  it("put a marked file in the real-sql group with that group's settings and keep it out of the parallel group", () => {
    const realSql = webTestGroupOptions("real-sql");
    expect(realSql.include).toContain(MARKED);
    expect(realSql.include).not.toContain("tests/vitest-test-groups.test.ts");
    expect(realSql).toMatchObject({ maxWorkers: REAL_SQL_MAX_WORKERS, testTimeout: REAL_SQL_TEST_TIMEOUT_MS, hookTimeout: REAL_SQL_TEST_TIMEOUT_MS, exclude: BASE_EXCLUDE });
    const parallel = webTestGroupOptions("parallel");
    expect(parallel.exclude).toEqual(expect.arrayContaining([...BASE_EXCLUDE, MARKED]));
    expect(parallel.include).toBeUndefined();
  });

  it("are what the web vitest config runs with", () => {
    const config = readFileSync(new URL("../vitest.config.ts", import.meta.url), "utf8");
    expect(config).toContain("test: webTestGroupOptions(process.env.FLUXIQ_TEST_GROUP)");
  });

  it("refuse a run that would leave out a marked file its filters matched, as Core's config does", () => {
    const config = readFileSync(new URL("../vitest.config.ts", import.meta.url), "utf8");
    expect(config).toContain("refuseUncoveredTestGroups({ env: process.env,");
    expect(config).toContain("../../packages/fluxiq/tests/refuse-uncovered-test-groups.ts");
  });
});
