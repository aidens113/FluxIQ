/** One command to run: its arguments, folder, standard input, and whether its output is shown as it runs. */
export type CommandRequest = {
  args: readonly string[];
  cwd?: string;
  /** Text or bytes written to the program's standard input, then closed. */
  input?: string | Uint8Array;
  /** A file streamed to the program's standard input (an image archive too large to hold in memory); not with `input`. */
  inputFile?: string;
  /** Show the command's output live (builds, compose up); it is still collected. */
  echo?: boolean;
  /** Variables added to the program's environment (Compose interpolation values); never a secret. */
  env?: Readonly<Record<string, string>>;
};

/** What a command answered. A program that could not be started answers code 127. */
export type CommandResult = {
  code: number;
  stdout: string;
  stderr: string;
};

/** Runs external programs (`docker`, `ssh`, `certutil`). Injected, so everything above it is testable without Docker or a server. */
export type CommandRunner = {
  run(command: string, request: CommandRequest): Promise<CommandResult>;
};
