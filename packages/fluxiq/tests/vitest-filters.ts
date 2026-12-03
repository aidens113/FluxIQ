// The file filters of a vitest command line: the positional arguments after the
// command. A flag's value (`-t name`, `--reporter dot`) is not a filter, so the
// flags that take a separate value are listed; an unlisted one only risks a value
// read as a filter that matches no file, which refuses nothing it should not.
const VALUE_FLAGS = new Set([
  "-t", "--testNamePattern", "-c", "--config", "-r", "--root", "--dir", "--reporter", "--outputFile", "--project", "--maxWorkers", "--minWorkers",
  "--pool", "--shard", "--environment", "--testTimeout", "--hookTimeout", "--retry", "--exclude", "--mode", "--sequence.seed",
  "--coverage.reporter", "--coverage.provider", "--setupFiles", "--globalSetup"
]);
const COMMANDS_BY_FILTER = new Set(["run", "watch", "dev"]);
const COMMANDS_NOT_BY_FILTER = new Set(["related", "list", "bench", "typecheck", "init"]);

/**
 * The filters `argv` (`process.argv` of the vitest process) selects test files by, or
 * `undefined` when the command picks files another way (`related`, `list`) and the
 * filters say nothing about which files run.
 */
export function vitestFilters(argv: readonly string[]): string[] | undefined {
  const rest = argv.slice(2);
  const first = rest[0];
  if (first !== undefined && COMMANDS_NOT_BY_FILTER.has(first)) return undefined;
  const filters: string[] = [];
  for (let index = first !== undefined && COMMANDS_BY_FILTER.has(first) ? 1 : 0; index < rest.length; index += 1) {
    const arg = rest[index]!;
    if (arg.startsWith("-")) {
      if (!arg.includes("=") && VALUE_FLAGS.has(arg)) index += 1;
    } else filters.push(arg);
  }
  return filters;
}
