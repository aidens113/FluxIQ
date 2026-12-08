import { BackupError } from "../../../platform/backup/index.ts";

/** Where `fluxiq backup` and `fluxiq export` write, and the environment their defaults come from. */
export type BackupCommandIo = { stdout(text: string): void; stderr(text: string): void; env?: Readonly<Record<string, string | undefined>> };

/** Prints a failure: its machine code as JSON on stdout, the reason on stderr. Returns exit code 1. */
export function reportFailure(command: string, error: unknown, io: BackupCommandIo): number {
  const code = error instanceof BackupError ? error.code : `${command.split(" ")[1] ?? "backup"}.failed`;
  io.stdout(`${JSON.stringify({ ok: false, code })}\n`);
  io.stderr(`${command} failed: ${error instanceof Error ? error.message : String(error)}\n`);
  return 1;
}
