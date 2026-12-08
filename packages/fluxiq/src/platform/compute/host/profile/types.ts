import type { Readable } from "node:stream";
import type { DockerCommandResult } from "../../../environments/index.ts";

/** One streaming `docker` command: its standard output as a stream, and its end. */
export type DockerStreamRun = {
  stdout: Readable;
  /** Settles when the program ends; a nonzero `code` is a failure the caller reports. */
  done: Promise<DockerCommandResult>;
};

/** Runs `docker` with streamed standard input and output, for transfers too large to buffer. Injected for tests. */
export interface DockerStreamRunner {
  stream(args: readonly string[], stdin?: Readable): DockerStreamRun;
}

export type HostProfileExport = {
  /** The environment's stopped container (`<project>-env-<environmentId>`). */
  container: string;
  /** The image's `com.fluxiq.environment.profile-exclude` paths, applied in a throwaway container, never parsed here. */
  exclude: readonly string[];
  /** The environment's disk limit; a larger export fails, it is never cut short silently. */
  maxBytes: number;
};

export type HostProfileImport = {
  /** A created, not started, container of the environment. */
  container: string;
  /** Gzip tar of the profile, exactly as an export produced it. */
  source: Readable;
  maxBytes: number;
};

/**
 * What the executor calls to move a profile (design section 6). The bytes are opaque here: a gzip tar
 * that only Docker's own `docker cp` ever extracts, into the environment's own container.
 */
export interface HostProfileTransfer {
  /** Streams the profile out as gzip tar; the stream errors if the export fails or exceeds `maxBytes`. */
  export(input: HostProfileExport): Readable;
  /** Writes the profile into the container; resolves only once Docker finished it. */
  import(input: HostProfileImport): Promise<{ bytes: number }>;
}
