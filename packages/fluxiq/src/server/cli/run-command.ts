import { runCli, type CliEngine } from "@fluxiq/sdk/cli";
import { OPERATOR_COMMANDS } from "./backup/index.ts";
import { runDevCommand } from "./dev-command.ts";
import { runStorageCommand } from "./storage/index.ts";

/** `dev` and `storage` in this process: the engine's half of the one `fluxiq` command. */
const ENGINE: CliEngine = {
  dev: (args) => runDevCommand(args),
  storage: (args, io) => runStorageCommand(args, { stdout: io.out, stderr: io.err })
};

/**
 * The `fluxiq` command, as the engine package's bin runs it. The command table and the help
 * are the SDK's (`@fluxiq/sdk/cli`), the same as its own bin runs, so every command works
 * whichever bin a package manager links; only `dev` and `storage` are here. The operator
 * commands `backup` and `export` are this bin's alone (`OPERATOR_COMMANDS`). Sets the exit code.
 */
export async function runFluxIQCommand(argv: readonly string[]): Promise<void> {
  const io = { out: (text: string) => void process.stdout.write(text), err: (text: string) => void process.stderr.write(text), env: process.env, cwd: process.cwd() };
  const operator = argv[0] !== undefined && Object.hasOwn(OPERATOR_COMMANDS, argv[0]) ? OPERATOR_COMMANDS[argv[0]] : undefined;
  process.exitCode = operator ? await operator(argv.slice(1), io) : await runCli([...argv], io, ENGINE);
}
