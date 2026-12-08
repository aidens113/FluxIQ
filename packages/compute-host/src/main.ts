#!/usr/bin/env node
// The compute host image's entry point: `join`, `agent`, `executor` or `replace`.
import { runComputeHostProcess } from "./process/index.ts";

process.exitCode = await runComputeHostProcess(process.argv.slice(2));
