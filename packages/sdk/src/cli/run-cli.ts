// The command line: picks the command, runs it, and turns an error into a message and
// an exit code. It never prints a key. Both `fluxiq` bins (the SDK's and the engine's) run
// this one table, so every command is there whichever bin a package manager links.

import { SdkError } from "../errors/index.ts";
import type { CliEngine } from "./cli-engine.ts";
import type { CliIo } from "./cli-io.ts";
import { COMMAND_HELP } from "./command-help.ts";
import { delegatedEngine } from "./delegated-engine.ts";
import { HELP_TEXT } from "./help-text.ts";
import { initCommand } from "./init-command.ts";
import { inspectCommand } from "./inspect-command.ts";
import { learnCommand } from "./learn-command.ts";
import { pinCommand } from "./pin-command.ts";
import { runsCommand } from "./runs-command.ts";

const HELP_FLAGS = new Set(["--help", "-h"]);

/**
 * Runs `fluxiq <argv>` and returns the exit code. `engine` runs `dev` and `storage`:
 * the engine package passes its own, in process; without it they go to the engine
 * package found in the project.
 */
export async function runCli(argv: string[], io: CliIo, engine: CliEngine = delegatedEngine): Promise<number> {
  const [command, ...args] = argv;
  try {
    if (command !== undefined && Object.hasOwn(COMMAND_HELP, command) && args.some((argument) => HELP_FLAGS.has(argument))) {
      io.out(`${COMMAND_HELP[command]}\n`);
      return 0;
    }
    switch (command) {
      case "init":
        return initCommand(io);
      case "dev":
        return await engine.dev(args, io);
      case "storage":
        return await engine.storage(args, io);
      case "compute":
        return await (engine.compute ?? delegatedEngine.compute!)(args, io);
      case "runs":
        return await runsCommand(args, io);
      case "inspect":
        return await inspectCommand(args, io);
      case "pin":
        return await pinCommand(args, io);
      case "learn":
        return await learnCommand(args, io);
      case undefined:
      case "help":
      case "--help":
      case "-h":
        if (args[0] !== undefined && Object.hasOwn(COMMAND_HELP, args[0])) io.out(`${COMMAND_HELP[args[0]]}\n`);
        else io.out(HELP_TEXT);
        return 0;
      default:
        io.err(`Unknown command "${command}".\n\n${HELP_TEXT}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof SdkError) {
      io.err(`fluxiq: ${error.message}\n${error.hint === undefined ? "" : `  ${error.hint}\n`}`);
      return error.code === "cli" ? 2 : 1;
    }
    throw error;
  }
}
