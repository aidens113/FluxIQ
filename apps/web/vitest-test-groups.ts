import path from "node:path";
import { fileURLToPath } from "node:url";
import { testGroupOptions, type TestGroupOptions } from "../../packages/fluxiq/tests/test-groups.ts";

const packageRoot = fileURLToPath(new URL(".", import.meta.url));
const EXCLUDE = ["e2e/**", "**/node_modules/**", "**/dist/**"];

/**
 * The web tests' vitest options for one test group, exactly as `packages/fluxiq` runs them
 * (docs/architecture/code-structure.md, Test groups; t1121): `scripts/vitest-groups.mjs` sets
 * `FLUXIQ_TEST_GROUP`, the `parallel` group is every file without the real-SQL marker at full
 * concurrency, `real-sql` every marked file with few workers and the real-SQL timeout. Core's guard
 * runs before every file: it fails a file that opens a real database without the marker, and gives a
 * marked file that timeout in a plain `vitest run <path>` too. Both are Core's, reused, not copied.
 */
export function webTestGroupOptions(group: string | undefined): TestGroupOptions & { setupFiles: string[]; exclude: string[] } {
  const options = testGroupOptions(group, packageRoot, EXCLUDE);
  return {
    ...options,
    exclude: options.exclude ?? EXCLUDE,
    setupFiles: [path.resolve(packageRoot, "..", "..", "packages", "fluxiq", "tests", "real-sql-guard.ts")]
  };
}
