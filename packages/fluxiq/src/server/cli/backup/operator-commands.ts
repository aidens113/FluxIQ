import { runBackupCommand } from "./run-backup-command.ts";
import { runExportCommand } from "./run-export-command.ts";

/** The process's output and environment, as the `fluxiq` bin hands them over. */
type OperatorIo = { out(text: string): void; err(text: string): void; env: Readonly<Record<string, string | undefined>> };

/**
 * The operator commands only the engine's own `fluxiq` bin runs, by name:
 * `backup` and `export` work on a data root offline, on the server that holds
 * it (the container image runs them as `fluxiq backup ...`). They are not in
 * the SDK's command table, which a program's project links and which has no
 * data root to work on.
 */
export const OPERATOR_COMMANDS: Readonly<Record<string, (args: string[], io: OperatorIo) => Promise<number>>> = {
  backup: (args, io) => runBackupCommand(args, { stdout: io.out, stderr: io.err, env: io.env }),
  export: (args, io) => runExportCommand(args, { stdout: io.out, stderr: io.err, env: io.env })
};
