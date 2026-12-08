import { runCli, type CliEngine } from "@fluxiq/sdk/cli";
import { nodeComputeCommandIo, runComputeCommand } from "../../platform/compute/index.ts";
import { runDevCommand } from "./dev-command.ts";
import { runStorageCommand } from "./storage/index.ts";

/** `dev` and `storage` in this process: the engine's half of the one `fluxiq` command. */
const ENGINE: CliEngine = {
  dev: (args) => runDevCommand(args),
  storage: (args, io) => runStorageCommand(args, { stdout: io.out, stderr: io.err }),
  compute: (args, io) => runComputeCommand(args, nodeComputeCommandIo(io))
};

/**
 * The `fluxiq` command, as the engine package's bin runs it. The command table and the help
 * are the SDK's (`@fluxiq/sdk/cli`), the same as its own bin runs, so every command works
 * whichever bin a package manager links; only `dev` and `storage` are here. Sets the exit code.
 */
export async function runFluxIQCommand(argv: readonly string[]): Promise<void> {
  process.exitCode = await runCli([...argv], { out: (text) => void process.stdout.write(text), err: (text) => void process.stderr.write(text), env: process.env, cwd: process.cwd() }, ENGINE);
}
