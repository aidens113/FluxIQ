import type { Dirent } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { JsonObject } from "../../../../core/index.ts";
import { ProgramJsonStore } from "../../../../framework/persistence/program-state/storage.ts";
import { AutomationStudioFlowPaths, type AutomationStudioProjectPaths } from "../../../../framework/automation-service/service/paths/index.ts";
import type { AutomationStudioDomainBuildStatePlace as Place, AutomationStudioDomainBuildStateStorage } from "./types.ts";

// Each record is one program-state document under the Flow's own directory,
// `<flow>/domain-build-state/<place>.json`, written through `ProgramJsonStore`
// in the file layout. Writing one record writes that file alone. A storage
// root in the SQLite layout (v2) holds the same documents as rows, reached
// through the store's own connections instead (`./rows.ts`).

export class AutomationStudioDomainBuildStateFiles implements AutomationStudioDomainBuildStateStorage {
  private readonly flows: AutomationStudioFlowPaths;

  constructor(projects: AutomationStudioProjectPaths) {
    this.flows = new AutomationStudioFlowPaths(projects);
  }

  async read(place: Place): Promise<JsonObject | undefined> {
    const stored = await this.document(place).read();
    // A document is never written empty (`../record.ts`), so empty is the store's word for none.
    return Object.keys(stored).length > 0 ? stored : undefined;
  }

  async write(place: Place, record: JsonObject): Promise<void> {
    await this.document(place).write(record);
  }

  async remove(place: Place): Promise<void> {
    const file = this.file(place);
    // The row in the SQLite layout; the file in the file layout. Each is a no-op in the other layout.
    await ProgramJsonStore.deletePath(file);
    await rm(file, { force: true });
  }

  async removeTree(place: Place): Promise<void> {
    const directory = this.directory(place);
    await ProgramJsonStore.deletePath(directory);
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  }

  async children(place: Place, name: string): Promise<JsonObject[]> {
    const directory = this.directory(place);
    const rows = await ProgramJsonStore.listDirectoryDocuments<JsonObject>(directory, `${name}.json`);
    if (rows !== null) return rows;
    let entries: Dirent[];
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      // No directory: nothing was ever stored under it. Any other failure is the caller's.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const found: JsonObject[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const record = await this.read({ ...place, path: [...place.path, entry.name, name] });
      if (record !== undefined) found.push(record);
    }
    return found;
  }

  private document(place: Place): ProgramJsonStore<JsonObject> {
    return new ProgramJsonStore<JsonObject>(this.file(place), () => ({}));
  }

  private file(place: Place): string {
    return `${this.directory(place)}.json`;
  }

  private directory(place: Place): string {
    return path.join(this.flows.flowDirectory(place.projectId, place.flowId), "domain-build-state", ...place.path);
  }
}
