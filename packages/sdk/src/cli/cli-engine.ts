// The two commands that need the engine itself. The engine package supplies them in
// process; the SDK's own bin hands them to the engine package it finds in the project.

import type { CliIo } from "./cli-io.ts";

export type CliEngine = {
  /** `fluxiq dev [flags]`: serves until stopped. Resolves with the exit code. */
  dev(args: string[], io: CliIo): Promise<number>;
  /** `fluxiq storage <step> [flags]`: one offline storage step. Resolves with the exit code. */
  storage(args: string[], io: CliIo): Promise<number>;
  /** `fluxiq compute join <address>`: joins this machine as a compute host; the engine package's own when left out. */
  compute?(args: string[], io: CliIo): Promise<number>;
};
