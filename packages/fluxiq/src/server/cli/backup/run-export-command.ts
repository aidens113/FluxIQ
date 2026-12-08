import path from "node:path";
import { exportAccount, type AccountExportWorkspace } from "../../../platform/export/index.ts";
import { loadFluxIQHostRegistration, resolveFluxIQHostModulePath } from "../../host-module/index.ts";
import { openHostInstance } from "../open-host-instance.ts";
import { EXPORT_USAGE } from "./export-usage.ts";
import { holdDataRoot, type HoldDataRootOptions } from "./hold-data-root.ts";
import { parseFlags } from "./parse-flags.ts";
import { reportFailure, type BackupCommandIo } from "./report-failure.ts";

/**
 * `fluxiq export account --account <id> --out <file> [--root <dir>]`. Holds
 * the data root for the whole export and opens each workspace the account
 * owns as the web panel opens its instances (`FLUXIQ_HOST_MODULE` applied),
 * one at a time. Prints a summary as JSON; returns 0 done, 1 refused or
 * failed, 2 usage.
 */
export async function runExportCommand(argv: readonly string[], io: BackupCommandIo, options: { claim?: HoldDataRootOptions } = {}): Promise<number> {
  const [what, ...rest] = argv;
  if (what === "help" || what === "--help" || what === "-h" || rest.includes("--help") || rest.includes("-h")) {
    io.stdout(`${EXPORT_USAGE}\n`);
    return 0;
  }
  if (what !== "account") {
    io.stderr(`${what === undefined ? "Name what to export: account." : `Unknown export: ${what}`}\n\n${EXPORT_USAGE}\n`);
    return 2;
  }
  const parsed = parseFlags(rest, { root: "value", account: "value", out: "value" });
  const env = io.env ?? process.env;
  const root = parsed.ok ? (typeof parsed.flags.root === "string" ? parsed.flags.root : env.FLUXIQ_ROOT?.trim()) : undefined;
  const problem = !parsed.ok ? parsed.error
    : typeof parsed.flags.account !== "string" ? "--account is required."
      : typeof parsed.flags.out !== "string" ? "--out is required."
        : !root ? "Name the data root with --root (or set FLUXIQ_ROOT)." : null;
  if (problem !== null || !parsed.ok) {
    io.stderr(`${problem}\n\n${EXPORT_USAGE}\n`);
    return 2;
  }
  const rootDir = path.resolve(root!);
  try {
    const claim = await holdDataRoot(rootDir, "fluxiq export", io.stderr, options.claim);
    try {
      const result = await exportAccount({ rootDir, accountId: String(parsed.flags.account), out: String(parsed.flags.out), openWorkspace });
      io.stdout(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
      return 0;
    } finally {
      await claim.release();
    }
  } catch (error) {
    return reportFailure("fluxiq export account", error, io);
  }
}

async function openWorkspace(workspace: { rootDir: string }): Promise<AccountExportWorkspace> {
  const hostPath = resolveFluxIQHostModulePath();
  const fluxiq = await openHostInstance(workspace.rootDir, hostPath ? { path: hostPath, register: await loadFluxIQHostRegistration(hostPath) } : null);
  return { flows: fluxiq.programs.automationStudio, close: () => fluxiq.close() };
}
