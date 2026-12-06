// `fluxiq inspect <runId>`: one run's state, result, recorded settings provenance, and with --events its events.

import type { FluxNodeRunSetting, FluxNodeRunSettings } from "@fluxiq/contracts/fluxnode";
import { SdkError } from "../errors/index.ts";
import type { CliIo } from "./cli-io.ts";
import { connectFromFlags } from "./connect-from-flags.ts";
import { ENGINE_FLAGS, parseFlags } from "./parse-flags.ts";

function formatSetting(key: string, setting: FluxNodeRunSetting): string {
  const value = setting.value === undefined ? "(derived)" : JSON.stringify(setting.value);
  const parts: string[] = [setting.from === undefined ? setting.setBy : `${setting.setBy}: ${setting.from}`];
  if (setting.via !== undefined) parts.push(`via ${setting.via}`);
  if (setting.entries !== undefined) {
    const entries = Object.entries(setting.entries)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, source]) => `${id}: ${source.from === undefined ? source.setBy : `${source.setBy}: ${source.from}`}`);
    if (entries.length > 0) parts.push(entries.join(", "));
  }
  const applied =
    setting.applied === undefined
      ? ""
      : ` -> applied ${setting.applied.value === undefined ? "(derived)" : JSON.stringify(setting.applied.value)} (${setting.applied.why})`;
  return `${key}: ${value} (${parts.join("; ")})${applied}`;
}

function writeSettings(io: CliIo, settings: FluxNodeRunSettings | undefined): void {
  if (settings === undefined) return;
  const keys = Object.keys(settings).sort((left, right) => left.localeCompare(right));
  if (keys.length === 0) return;
  io.out("  settings:\n");
  for (const key of keys) io.out(`    ${formatSetting(key, settings[key]!)}\n`);
}

/** `fluxiq inspect <runId> [--events] [--json]`. */
export async function inspectCommand(args: string[], io: CliIo): Promise<number> {
  const flags = parseFlags(args, { ...ENGINE_FLAGS, events: { type: "boolean" } });
  const runId = flags.positionals[0];
  if (runId === undefined) throw new SdkError("cli", "Name the run: fluxiq inspect <runId>.");
  const fluxiq = await connectFromFlags(flags, io);
  const state = await fluxiq.getRun(runId);
  const events = [];
  if (flags.values.events === true) for await (const event of fluxiq.follow(runId)) events.push(event);
  if (flags.values.json === true) {
    io.out(`${JSON.stringify(flags.values.events === true ? { run: state, events } : state, null, 2)}\n`);
    return 0;
  }
  io.out(`${state.name}  ${state.state}  $${state.cost.usd.toFixed(4)} spent\n`);
  const result = state.result;
  if (result !== undefined) {
    io.out(`  path ${result.path}, verdict ${result.verdict.label}${result.verdict.by === undefined ? "" : ` by ${result.verdict.by}`}, ${result.cost.calls} model calls, ${result.timings.durationMs} ms\n`);
    if (result.waitingFor !== undefined) io.out(`  waiting for a person: ${result.waitingFor}\n`);
    if (result.resumeHandle !== undefined) io.out(`  resume handle: ${result.resumeHandle}\n`);
    if (result.outputs !== undefined) io.out(`  outputs: ${JSON.stringify(result.outputs)}\n`);
    writeSettings(io, result.settings);
  }
  for (const event of events) io.out(`  #${event.seq} ${event.type}${event.type === "step" ? ` ${event.state} ${event.label}` : ""}\n`);
  return 0;
}
