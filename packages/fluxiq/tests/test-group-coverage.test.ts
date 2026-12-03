import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listTestFiles } from "./list-test-files.ts";
import { refuseUncoveredTestGroups } from "./refuse-uncovered-test-groups.ts";
import { REAL_SQL_MARKER } from "./test-groups.ts";
import { vitestFilters } from "./vitest-filters.ts";

// Guards the rule that a run can never report success while a real-SQL file its
// filters matched was left out (or run beside the rest at full concurrency):
// `refuse-uncovered-test-groups.ts`, called by the vitest configs.

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-group-coverage-"));
  await file("src/sql/tests/db.test.ts", `${REAL_SQL_MARKER}\n`);
  await file("src/sql/tests/more.test.ts", `${REAL_SQL_MARKER}\n`);
  await file("src/sql/tests/plain.test.ts", "\n");
  await file("src/other/tests/plain.test.ts", "\n");
  await file("src/other/tests/fixture.ts", "\n");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function file(relative: string, source: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), source);
}

const argv = (...rest: string[]): string[] => ["node", "vitest.mjs", "run", ...rest];

describe("listTestFiles", () => {
  it("lists every test file at any depth, as root-relative POSIX paths, marked or not", () => {
    expect(listTestFiles(root)).toEqual(["src/other/tests/plain.test.ts", "src/sql/tests/db.test.ts", "src/sql/tests/more.test.ts", "src/sql/tests/plain.test.ts"]);
  });
});

describe("vitestFilters", () => {
  it("takes the positional arguments after the command and skips flags and the values of flags that take one", () => {
    expect(vitestFilters(argv("src/a", "--passWithNoTests", "-t", "some name", "--reporter=dot", "--reporter", "dot", "src/b"))).toEqual(["src/a", "src/b"]);
    expect(vitestFilters(["node", "vitest.mjs", "src/a"])).toEqual(["src/a"]);
    expect(vitestFilters(argv())).toEqual([]);
  });

  it("gives up (undefined) for a command whose files are not chosen by the filters", () => {
    expect(vitestFilters(["node", "vitest.mjs", "related", "src/a.ts"])).toBeUndefined();
    expect(vitestFilters(["node", "vitest.mjs", "list", "src"])).toBeUndefined();
  });
});

describe("refuseUncoveredTestGroups", () => {
  const refuse = (env: Record<string, string>, ...rest: string[]) => () => refuseUncoveredTestGroups({ env, root, argv: argv(...rest) });

  it("lets a plain run of one real-SQL file, or one ordinary file, or a directory of one group, just run", () => {
    expect(refuse({}, "src/sql/tests/db.test.ts")).not.toThrow();
    expect(refuse({}, "src/other/tests/plain.test.ts")).not.toThrow();
    expect(refuse({}, "src/sql/tests/db.test.ts", "src/sql/tests/more.test.ts")).not.toThrow();
    expect(refuse({}, "src/other")).not.toThrow();
  });

  it("refuses a plain run whose filters match files of both groups, naming the grouped command", () => {
    expect(refuse({}, "src/sql")).toThrow(/node \.\.\/\.\.\/scripts\/vitest-groups\.mjs --groups=parallel,real-sql src\/sql/u);
    expect(refuse({})).toThrow(/--groups=parallel,real-sql/u);
  });

  it("refuses a single-group run whose filters match files of the other group, so a marked file is never left out silently", () => {
    expect(refuse({ FLUXIQ_TEST_GROUP: "parallel" }, "src/sql")).toThrow(/real-sql/u);
    expect(refuse({ FLUXIQ_TEST_GROUP: "real-sql" }, "src/sql")).toThrow(/parallel/u);
    expect(refuse({ FLUXIQ_TEST_GROUP: "parallel" }, "src/sql/tests/db.test.ts")).toThrow(/--groups=parallel,real-sql/u);
  });

  it("lets a single-group run through when its filters match only that group", () => {
    expect(refuse({ FLUXIQ_TEST_GROUP: "real-sql" }, "src/sql/tests/db.test.ts")).not.toThrow();
    expect(refuse({ FLUXIQ_TEST_GROUP: "parallel" }, "src/other")).not.toThrow();
  });

  it("lets the grouped runner through, one group at a time, because the groups it names together cover every file", () => {
    for (const group of ["parallel", "real-sql"]) {
      expect(refuse({ FLUXIQ_TEST_GROUP: group, FLUXIQ_TEST_GROUPS: "parallel,real-sql" }, "src/sql")).not.toThrow();
      expect(refuse({ FLUXIQ_TEST_GROUP: group, FLUXIQ_TEST_GROUPS: "parallel,real-sql" })).not.toThrow();
    }
  });

  it("still refuses when the runner was asked for one group only", () => {
    expect(refuse({ FLUXIQ_TEST_GROUP: "parallel", FLUXIQ_TEST_GROUPS: "parallel" }, "src/sql")).toThrow(/real-sql/u);
  });
});
