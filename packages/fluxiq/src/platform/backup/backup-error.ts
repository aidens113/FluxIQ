/**
 * A backup, restore or verify step refused or failed. `code` is a stable
 * machine code (`backup.*`, `restore.*`, `verify.*`) that the command prints
 * and monitoring records; `message` says what was wrong in words and never
 * carries a key, a secret value or a record's contents.
 */
export class BackupError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options: { cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "BackupError";
    this.code = code;
  }
}
