#!/usr/bin/env node
// The `fluxiq` command, the package's `bin`: the SDK's command table with this engine's
// `dev` and `storage` (see run-command.ts).
import { runFluxIQCommand } from "./run-command.ts";

await runFluxIQCommand(process.argv.slice(2));
