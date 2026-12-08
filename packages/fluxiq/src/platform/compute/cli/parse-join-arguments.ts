/** What `fluxiq compute join` was asked to do. */
export type ComputeJoinArguments = {
  origin: string;
  /** Where the token comes from: typed at a prompt, standard input (`--token -`) or a file. */
  token: { from: "prompt" } | { from: "stdin" } | { from: "file"; path: string };
  caFile: string | null;
  releaseKeyFiles: string[];
  updates: "automatic" | "manual";
};

/** A usage mistake; the command prints it with the usage and exits 2. */
export class ComputeUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComputeUsageError";
  }
}

const VALUE_FLAGS = new Set(["--token", "--token-file", "--ca", "--release-key", "--updates"]);

/**
 * Reads `join <origin> [--token - | --token-file <file>] [--ca <file>] [--release-key <file>]...
 * [--updates manual]`. A token written on the command line is refused (M7): argv is visible to every
 * process on the machine and kept in shell history.
 */
export function parseComputeJoinArguments(args: readonly string[]): ComputeJoinArguments {
  const [step, ...rest] = args;
  if (step !== "join") throw new ComputeUsageError(step === undefined ? "Name a step: join." : `Unknown step "${step}".`);
  let origin: string | null = null;
  let token: ComputeJoinArguments["token"] = { from: "prompt" };
  let caFile: string | null = null;
  const releaseKeyFiles: string[] = [];
  let updates: ComputeJoinArguments["updates"] = "automatic";
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]!;
    if (!VALUE_FLAGS.has(arg)) {
      if (arg.startsWith("-")) throw new ComputeUsageError(`Unknown flag ${arg}.`);
      if (origin !== null) throw new ComputeUsageError("Name one server address.");
      origin = arg;
      continue;
    }
    const value = rest[index + 1];
    index += 1;
    if (value === undefined) throw new ComputeUsageError(`${arg} needs a value.`);
    if (arg === "--token") {
      if (value !== "-") throw new ComputeUsageError("A join token is never written on the command line. Run the command without --token to be asked for it, or use --token - (standard input) or --token-file <file>.");
      token = { from: "stdin" };
    } else if (arg === "--token-file") token = { from: "file", path: value };
    else if (arg === "--ca") caFile = value;
    else if (arg === "--release-key") releaseKeyFiles.push(value);
    else if (value === "manual" || value === "automatic") updates = value;
    else throw new ComputeUsageError("--updates is manual or automatic.");
  }
  if (origin === null) throw new ComputeUsageError("Name the server address, such as https://app.example.org.");
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new ComputeUsageError(`"${origin}" is not a server address.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new ComputeUsageError("The server address starts with https://.");
  return { origin: url.origin, token, caFile, releaseKeyFiles, updates };
}
