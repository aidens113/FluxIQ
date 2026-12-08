import { runComputeAgent } from "./agent-process.ts";
import { runComputeExecutor } from "./executor-process.ts";
import { runComputeJoin } from "./join-process.ts";
import { runComputeReplace } from "./replace-process.ts";

/** Runs one of the image's processes and answers its exit code; a failure prints its message only. */
export async function runComputeHostProcess(argv: readonly string[]): Promise<number> {
  const [command, ...args] = argv;
  const log = (line: string): void => {
    process.stderr.write(`${new Date().toISOString()} ${line}\n`);
  };
  try {
    switch (command) {
      case "join": return await runComputeJoin(args, log);
      case "agent": return await runComputeAgent(log);
      case "executor": return await runComputeExecutor(log);
      case "replace": return await runComputeReplace(args, log);
      default:
        log("Usage: join <server address> | agent | executor | replace <image>");
        return 2;
    }
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
