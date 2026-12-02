import type { JsonObject } from "../../../../core/index.ts";
import { safeSegment } from "../../../../framework/persistence/program-state/storage.ts";
import type { AutomationStudioDomainBuildStatePlace as Place, AutomationStudioDomainBuildStateStorage } from "./types.ts";

// The same records in this process's memory, for a service with no storage
// root, for that service's lifetime. Places are named as the file layout names
// them -- the project and Flow folded as their directories fold -- so a service
// with no root keeps apart exactly what one with a root keeps apart. Every
// record goes in and comes out as a copy.

export class AutomationStudioDomainBuildStateMemory implements AutomationStudioDomainBuildStateStorage {
  private readonly records = new Map<string, JsonObject>();

  async read(place: Place): Promise<JsonObject | undefined> {
    const record = this.records.get(idOf(place));
    return record === undefined ? undefined : structuredClone(record);
  }

  async write(place: Place, record: JsonObject): Promise<void> {
    this.records.set(idOf(place), structuredClone(record));
  }

  async remove(place: Place): Promise<void> {
    this.records.delete(idOf(place));
  }

  async removeTree(place: Place): Promise<void> {
    const prefix = `${idOf(place)}/`;
    for (const id of [...this.records.keys()]) if (id.startsWith(prefix)) this.records.delete(id);
  }

  async children(place: Place, name: string): Promise<JsonObject[]> {
    const prefix = `${idOf(place)}/`;
    const found: JsonObject[] = [];
    for (const [id, record] of this.records) {
      const below = id.startsWith(prefix) ? id.slice(prefix.length).split("/") : [];
      if (below.length === 2 && below[1] === name) found.push(structuredClone(record));
    }
    return found;
  }
}

function idOf(place: Place): string {
  return [safeSegment(place.projectId), safeSegment(place.flowId), ...place.path].join("/");
}
