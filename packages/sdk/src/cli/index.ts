// `@fluxiq/sdk/cli`: the one `fluxiq` command line, for the engine package's bin to run
// with its own `dev` and `storage`. Importing it starts nothing; `bin.ts` is the bin.
export type { CliEngine } from "./cli-engine.ts";
export type { CliIo } from "./cli-io.ts";
export { COMMAND_HELP } from "./command-help.ts";
export { HELP_TEXT } from "./help-text.ts";
export { runCli } from "./run-cli.ts";
