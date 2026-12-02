import path from "node:path";
import type { JsonObject } from "../../../../core/index.ts";
import type { SQLiteConnectionPool } from "../../../../framework/persistence/repository/connection-pool.ts";
import { createRecord, SQLiteRepository } from "../../../../framework/persistence/repository/sqlite-repository.ts";
import { AutomationStudioFlowPaths, type AutomationStudioProjectPaths } from "../../../../framework/automation-service/service/paths/index.ts";
import type { AutomationStudioDomainBuildStatePlace as Place, AutomationStudioDomainBuildStateStorage } from "./types.ts";

// The records as rows of a storage root's SQLite layout (v2): the very rows
// `ProgramJsonStore` reads and writes for `<flow>/domain-build-state/<place>.json`
// (same table, same ids), reached through a connection pool the store owns.
//
// **Why not through `ProgramJsonStore`** (t1124). Its pool keeps a connection
// only inside a unit of work's `keepWhile`; a build's writes come one call at a
// time, outside any, so each opened the database, readied it, wrote and closed
// it, and closing the last connection of a WAL database checkpoints it. Measured
// on 2026-12-01: 29.9 ms per write that way, 7.0 ms on a kept connection (reads
// 4.6 ms against 0.7 ms). So the store keeps its connection open between its
// operations for the idle grace every store that owns its SQLite connections
// uses (`SQLITE_STORE_IDLE_CLOSE_MS`), and closes it with `close`.

/** Where a storage root's rows are: its directory, which table, and the prefix its ids drop. */
export type AutomationStudioDomainBuildStateRowsLayout = { rootDir: string; kind: "program.state" | "automation.state"; prefix: string };

export class AutomationStudioDomainBuildStateRows implements AutomationStudioDomainBuildStateStorage {
  private readonly flows: AutomationStudioFlowPaths;
  private readonly repository: SQLiteRepository;

  constructor(projects: AutomationStudioProjectPaths, private readonly layout: AutomationStudioDomainBuildStateRowsLayout, connections: SQLiteConnectionPool) {
    this.flows = new AutomationStudioFlowPaths(projects);
    this.repository = new SQLiteRepository({ rootDir: layout.rootDir, kind: layout.kind, layoutVersion: 2, connections });
  }

  async read(place: Place): Promise<JsonObject | undefined> {
    const row = await this.repository.get(this.idOf(place));
    return row === null ? undefined : row.data;
  }

  async write(place: Place, record: JsonObject): Promise<void> {
    await this.repository.put(createRecord({ id: this.idOf(place), kind: this.layout.kind, data: record }));
  }

  async remove(place: Place): Promise<void> {
    await this.repository.delete(this.idOf(place));
  }

  async removeTree(place: Place): Promise<void> {
    const id = this.idOf(place);
    // One statement for the whole tree, over the id index: every id under `<id>/` sorts before `<id>0` (`0` follows `/`).
    // Not `like`: ids hold `_`, which it reads as a wildcard.
    await this.repository.transaction({}, async (rows) => {
      await rows.run(`delete from ${this.repository.tableName} where id = ? or (id >= ? and id < ?)`, [id, `${id}/`, `${id}0`]);
    });
  }

  async children(place: Place, name: string): Promise<JsonObject[]> {
    const prefix = `${this.idOf(place)}/`;
    const rows = await this.repository.listByIdPrefix(prefix, {
      select: (id) => {
        const below = id.slice(prefix.length).split("/");
        return below.length === 2 && below[1] === name;
      }
    });
    return rows.map((row) => row.data);
  }

  /** The row id of `place`: its file's path under the storage root, less the layout's prefix and `.json`, as `ProgramJsonStore` names it. */
  private idOf(place: Place): string {
    const file = path.join(this.flows.flowDirectory(place.projectId, place.flowId), "domain-build-state", ...place.path);
    return path.relative(this.layout.rootDir, file).replaceAll("\\", "/").slice(this.layout.prefix.length);
  }
}
