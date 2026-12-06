// `fluxiq runs`: lists runs, newest first, and with --settings prints each run's recorded settings provenance.

import { FLUXNODE_RUN_STATES, type FluxNodeListRunsQuery, type FluxNodeRunSetting, type FluxNodeRunSettings } from "@fluxiq/contracts/fluxnode";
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

/** `fluxiq runs [--name <fluxnode>] [--state <state>] [--limit <n>] [--settings] [--json]`. */
export async function runsCommand(args: string[], io: CliIo): Promise<number> {
  const flags = parseFlags(args, { ...ENGINE_FLAGS, name: { type: "string" }, state: { type: "string" }, limit: { type: "string" }, cursor: { type: "string" }, settings: { type: "boolean" } });
  const query: Partial<FluxNodeListRunsQuery> = {};
  if (typeof flags.values.name === "string") query.name = flags.values.name;
  if (typeof flags.values.state === "string") {
    if (!(FLUXNODE_RUN_STATES as readonly string[]).includes(flags.values.state)) throw new SdkError("cli", `--state is one of ${FLUXNODE_RUN_STATES.join(", ")}.`);
    query.state = flags.values.state as FluxNodeListRunsQuery["state"];
  }
  if (typeof flags.values.limit === "string") query.limit = Number(flags.values.limit);
  if (typeof flags.values.cursor === "string") query.cursor = flags.values.cursor;
  const fluxiq = await connectFromFlags(flags, io);
  const page = await fluxiq.listRuns(query);
  const settingsByRun =
    flags.values.settings === true
      ? await Promise.all(page.runs.map(async (run) => (await fluxiq.getRun(run.runId)).result?.settings))
      : undefined;
  if (flags.values.json === true) {
    const out =
      settingsByRun === undefined
        ? page
        : {
            ...page,
            runs: page.runs.map((run, index) => {
              const recorded = settingsByRun[index];
              return recorded === undefined ? run : { ...run, settings: recorded };
            })
          };
    io.out(`${JSON.stringify(out, null, 2)}\n`);
    return 0;
  }
  if (page.runs.length === 0) io.out("No runs.\n");
  for (const [index, run] of page.runs.entries()) {
    io.out(`${run.runId}  ${run.state.padEnd(18)} ${(run.path ?? "-").padEnd(9)} $${run.cost.usd.toFixed(4)}  ${run.name}  ${new Date(run.startedAt).toISOString()}\n`);
    if (settingsByRun !== undefined) writeSettings(io, settingsByRun[index]);
  }
  if (page.nextCursor !== undefined) io.out(`More runs: add --cursor ${page.nextCursor}\n`);
  return 0;
}
