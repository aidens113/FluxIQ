import { existsSync } from "node:fs";
import path from "node:path";
import { SQLiteRepository } from "../../framework/persistence/repository/sqlite-repository.ts";

/** A provider key as an export names it: what it is and when, never its sealed value or custody. */
export type AccountExportKeyName = {
  id: string;
  name: string;
  kind: string;
  provider: string | null;
  scope: string;
  enabled: boolean;
  createdAtMs: number;
  updatedAtMs: number;
};

/**
 * The keys one person created in one state root, by name. Each field is
 * copied by name from the record, so a sealed value, a host custody wrap or
 * any field added later never reaches an export.
 */
export async function accountKeyNames(stateDir: string, accountId: string): Promise<AccountExportKeyName[]> {
  if (!existsSync(path.join(stateDir, "global.sqlite"))) return [];
  // `SecretKeysService.storeKind`: the Secret Keys rows of a root's global database.
  const repository = new SQLiteRepository({ rootDir: stateDir, kind: "secret.keys", layoutVersion: 2 });
  const names: AccountExportKeyName[] = [];
  for (const row of await repository.list({})) {
    const data = row.data;
    if (data.recordType !== "secret-key" || data.createdBy !== accountId) continue;
    names.push({
      id: String(data.id),
      name: String(data.name),
      kind: String(data.kind),
      provider: typeof data.provider === "string" ? data.provider : null,
      scope: String(data.scope),
      enabled: data.enabled === true,
      createdAtMs: Number(data.createdAtMs),
      updatedAtMs: Number(data.updatedAtMs)
    });
  }
  return names;
}
