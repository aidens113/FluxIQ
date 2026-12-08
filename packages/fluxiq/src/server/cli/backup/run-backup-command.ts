import { existsSync } from "node:fs";
import path from "node:path";
import { BackupError, createBackupKeyFile, createBackup } from "../../../platform/backup/index.ts";
import { restoreBackup, verifyRestoredRoot } from "../../../platform/restore/index.ts";
import { BACKUP_USAGE } from "./backup-usage.ts";
import { holdDataRoot, type HoldDataRootOptions } from "./hold-data-root.ts";
import { parseFlags, type FlagKind, type ParsedFlags } from "./parse-flags.ts";
import { reportFailure, type BackupCommandIo } from "./report-failure.ts";


/** Tests only: how the root is held. */
export type BackupCommandOptions = { claim?: HoldDataRootOptions };

const FLAGS: Record<string, Record<string, FlagKind>> = {
  key: { out: "value" },
  create: { root: "value", key: "value", out: "value", keyring: "value", live: "switch" },
  restore: { archive: "value", key: "value", root: "value", "keyring-out": "value" },
  verify: { root: "value", keyring: "value", "workspace-id": "value" }
};

/**
 * `fluxiq backup <key|create|restore|verify>`. Prints the result as JSON on
 * stdout; a refusal or failure prints `{ "ok": false, "code" }` there and the
 * reason on stderr. `verify` prints its whole report and fails when any check
 * failed. Returns the exit code: 0 done, 1 refused or failed, 2 usage.
 */
export async function runBackupCommand(argv: readonly string[], io: BackupCommandIo, options: BackupCommandOptions = {}): Promise<number> {
  const [action, ...rest] = argv;
  if (action === undefined || action === "help" || action === "--help" || action === "-h" || rest.includes("--help") || rest.includes("-h")) {
    if (action === undefined) {
      io.stderr(`Name what to do: key, create, restore or verify.\n\n${BACKUP_USAGE}\n`);
      return 2;
    }
    io.stdout(`${BACKUP_USAGE}\n`);
    return 0;
  }
  const kinds = Object.hasOwn(FLAGS, action) ? FLAGS[action] : undefined;
  if (kinds === undefined) {
    io.stderr(`Unknown backup action: ${action}\n\n${BACKUP_USAGE}\n`);
    return 2;
  }
  const parsed = parseFlags(rest, kinds);
  if (!parsed.ok) {
    io.stderr(`${parsed.error}\n\n${BACKUP_USAGE}\n`);
    return 2;
  }
  const env = io.env ?? process.env;
  const missing = requiredMissing(action, parsed.flags, env);
  if (missing !== null) {
    io.stderr(`${missing}\n\n${BACKUP_USAGE}\n`);
    return 2;
  }
  try {
    const result = await perform(action, parsed.flags, env, io, options);
    io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return typeof result === "object" && result !== null && "ok" in result && result.ok === false ? 1 : 0;
  } catch (error) {
    return reportFailure(`fluxiq backup ${action}`, error, io);
  }
}

function requiredMissing(action: string, flags: ParsedFlags, env: Readonly<Record<string, string | undefined>>): string | null {
  const required: Record<string, string[]> = { key: ["out"], create: ["key", "out"], restore: ["archive", "key"], verify: [] };
  for (const name of required[action] ?? []) {
    if (typeof flags[name] !== "string") return `--${name} is required.`;
  }
  if (action !== "key" && typeof flags.root !== "string" && !env.FLUXIQ_ROOT?.trim()) return "Name the data root with --root (or set FLUXIQ_ROOT).";
  return null;
}

async function perform(action: string, flags: ParsedFlags, env: Readonly<Record<string, string | undefined>>, io: BackupCommandIo, options: BackupCommandOptions): Promise<unknown> {
  const value = (name: string): string | undefined => (typeof flags[name] === "string" ? flags[name] : undefined);
  const rootDir = path.resolve(value("root") ?? env.FLUXIQ_ROOT?.trim() ?? ".");
  const keyring = value("keyring") ?? (env.FLUXIQ_SECRET_KEYS_KEYRING_FILE?.trim() || undefined);
  const stateDirName = env.FLUXIQ_DIR?.trim() || ".fluxiq";
  if ((action === "create" || action === "verify") && !existsSync(path.join(rootDir, stateDirName))) {
    throw new BackupError(action === "create" ? "backup.root_missing" : "verify.root_invalid", `There is no FluxIQ data at ${rootDir} (no ${stateDirName} folder).`);
  }
  switch (action) {
    case "key": {
      const out = path.resolve(value("out")!);
      await createBackupKeyFile(out);
      return { ok: true, key: out };
    }
    case "create": {
      const live = flags.live === true;
      const claim = live ? null : await holdDataRoot(rootDir, "fluxiq backup create", io.stderr, options.claim);
      try {
        return { ok: true, ...(await createBackup({ rootDir, out: value("out")!, backupKeyFile: value("key")!, keyringFile: keyring, live, stateDirName })) };
      } finally {
        await claim?.release();
      }
    }
    case "restore":
      return { ok: true, ...(await restoreBackup({ archive: value("archive")!, backupKeyFile: value("key")!, rootDir, keyringOut: value("keyring-out") })) };
    case "verify": {
      const claim = await holdDataRoot(rootDir, "fluxiq backup verify", io.stderr, options.claim);
      try {
        return await verifyRestoredRoot({ rootDir, stateDirName, keyringFile: keyring, workspaceId: value("workspace-id") ?? (env.FLUXIQ_WORKSPACE_ID?.trim() || undefined) });
      } finally {
        await claim.release();
      }
    }
    default:
      throw new BackupError("backup.failed", `Unknown backup action: ${action}`);
  }
}
