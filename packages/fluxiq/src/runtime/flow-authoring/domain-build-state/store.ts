import path from "node:path";
import type { JsonValue } from "../../../core/index.ts";
import { programStateRoot } from "../../../framework/persistence/program-state/state-root.ts";
import { safeSegment } from "../../../framework/persistence/program-state/storage.ts";
import { SQLiteConnectionPool } from "../../../framework/persistence/repository/connection-pool.ts";
import { SQLITE_STORE_IDLE_CLOSE_MS } from "../../../framework/persistence/repository/idle-close.ts";
import type { AutomationStudioProjectPaths } from "../../../framework/automation-service/service/paths/index.ts";
import { AUTOMATION_STUDIO_DOMAIN_BUILD_STATE_FORMATS as FORMATS } from "./formats.ts";
import { isAutomationStudioDomainBuildStateJson as isJson } from "./json-value.ts";
import { automationStudioDomainBuildStateLayout as layout } from "./layout.ts";
import { migrateAutomationStudioDomainBuildStateLegacy as carryLegacy } from "./legacy.ts";
import { automationStudioDomainBuildStateRecords as records } from "./record.ts";
import { AutomationStudioDomainBuildStateRefusal as Refusal } from "./refusal.ts";
import { AutomationStudioDomainBuildStateFiles, AutomationStudioDomainBuildStateMemory, AutomationStudioDomainBuildStateRows, type AutomationStudioDomainBuildStateRowsLayout, type AutomationStudioDomainBuildStateStorage as Storage } from "./storage/index.ts";
import type { AutomationStudioDomainBuildStateBuild as Build, AutomationStudioDomainBuildStateScope as Scope } from "./types.ts";

// The durable memory a registered domain keeps per build or per Flow (t728,
// audit finding 8). A domain kept its per-build memories and the ways out a
// person cleared in process memory only, so a restarted host forgot them and
// two hosts could never share them; Core owns durable state, so Core keeps it.
//
// **One record per value** (t1124). Each value is a record of its own, under
// its Flow, build and key (`./layout.ts`), written through `ProgramJsonStore`
// in the file layout, or as `ProgramJsonStore`'s own rows over connections the
// store keeps open between operations in the SQLite layout, or in memory by a
// service with no root (`./storage/`). Writing one key writes that record and
// nothing else. The service closes the kept connection with `close`.
//
// **No bound on what a build keeps** (t1124). Until t1124 a value past 64 KiB,
// a scope past 256 KiB or 64 keys was refused, and a Flow kept only its 16 most
// recently written builds, the rest dropped without a word. A domain's caller
// swallowed the refusal, so a large page's handle numbering was never kept and
// a restarted host refused handles it had printed (t1122). Now a value is
// refused only for not being plain JSON, and a name only for its format
// (`./formats.ts`).
//
// **A build's state lives as long as the build** (t1124). It goes when the
// engine ends the build -- finished, failed for good -- through `endBuild`, and
// when the Flow's next build starts (`startBuild`), every build of the Flow this
// host is not running goes with it: a build left by a host that has stopped,
// which Core never resumes (`../../project-agents/supervisor/state.ts`, t683).
// A build this host is running is one it started or has written under since,
// and has not ended. The Flow's own scope outlives every build.
//
// Values are opaque to Core: never read into, never logged, and absent from
// every refusal. A storage failure is never answered as absence: it reaches
// the caller as the error it is.

export class AutomationStudioDomainBuildStateStore {
  private readonly memory = new AutomationStudioDomainBuildStateMemory();
  /** The store's own SQLite connections, kept open between its operations for the idle grace (`./storage/rows.ts`). */
  private readonly connections = new SQLiteConnectionPool({ idleCloseMs: SQLITE_STORE_IDLE_CLOSE_MS });
  /** The builds this host is running (header), by `buildKey`. */
  private readonly live = new Set<string>();
  /** The builds whose marker this host has written, by `buildKey`. */
  private readonly marked = new Set<string>();
  /** Each (domain, Flow) whose schema-1 document this host has carried into records, or is carrying (`./legacy.ts`). */
  private readonly carried = new Map<string, Promise<void>>();

  /** `projects` is read when a value is first asked for, so the service can hand this out before its own paths exist. */
  constructor(private readonly projects: () => AutomationStudioProjectPaths) {}

  async get(domainId: string, scope: Scope, key: string): Promise<JsonValue | undefined> {
    checked(domainId, scope, key);
    const storage = await this.storageFor(domainId, scope);
    return records.valueOf(await storage.read(layout.value(domainId, scope, key)), nameOf(domainId, scope, key));
  }

  async put(domainId: string, scope: Scope, key: string, value: JsonValue): Promise<void> {
    checked(domainId, scope, key);
    if (!isJson(value)) throw new Refusal("domain_build_state.value_invalid", "value");
    const storage = await this.storageFor(domainId, scope);
    const at = layout.value(domainId, scope, key);
    if (scope.buildId !== undefined) await this.running(storage, { projectId: scope.projectId, flowId: scope.flowId, buildId: scope.buildId });
    await storage.write(at, records.value(nameOf(domainId, scope, key), value));
  }

  async drop(domainId: string, scope: Scope, key: string): Promise<boolean> {
    checked(domainId, scope, key);
    const storage = await this.storageFor(domainId, scope);
    const at = layout.value(domainId, scope, key);
    if (records.valueOf(await storage.read(at), nameOf(domainId, scope, key)) === undefined) return false;
    await storage.remove(at);
    return true;
  }

  /**
   * The Flow's next build, `build`, starts: it is running, and every build of
   * the Flow this host is not running is retired with every domain's values.
   */
  async startBuild(build: Build): Promise<void> {
    checkedBuild(build);
    this.live.add(buildKey(build));
    const storage = this.storage();
    for (const marker of await storage.children(layout.builds(build), layout.marker)) {
      const buildId = records.buildOf(marker);
      if (buildId === undefined || this.live.has(buildKey({ ...build, buildId }))) continue;
      await this.retire(storage, { ...build, buildId });
    }
  }

  /** `build` has ended, finished or failed for good: its values, for every domain, go. The Flow's own stay. */
  async endBuild(build: Build): Promise<void> {
    checkedBuild(build);
    await this.retire(this.storage(), build);
  }

  private async retire(storage: Storage, build: Build): Promise<void> {
    this.live.delete(buildKey(build));
    this.marked.delete(buildKey(build));
    await storage.removeTree(layout.build(build));
  }

  /** `build` is running on this host, and its marker is stored before its first value is. */
  private async running(storage: Storage, build: Build): Promise<void> {
    const key = buildKey(build);
    this.live.add(key);
    if (this.marked.has(key)) return;
    const directory = layout.build(build);
    await storage.write({ ...directory, path: [...directory.path, layout.marker] }, records.build(build));
    this.marked.add(key);
  }

  /** Closes the connection the store keeps between its operations in the SQLite layout; a later operation opens and closes its own. */
  async close(): Promise<void> {
    await this.connections.close();
  }

  private storage(): Storage {
    const projects = this.projects();
    if (!projects.root) return this.memory;
    const rows = rowsLayoutOf(projects.root);
    return rows === undefined ? new AutomationStudioDomainBuildStateFiles(projects) : new AutomationStudioDomainBuildStateRows(projects, rows, this.connections);
  }

  /** The storage, once `domainId`'s schema-1 document for the Flow, if any, is carried into records. */
  private async storageFor(domainId: string, scope: Scope): Promise<Storage> {
    const storage = this.storage();
    if (storage === this.memory) return storage;
    const key = JSON.stringify([domainId, safeSegment(scope.projectId), safeSegment(scope.flowId)]);
    let carried = this.carried.get(key);
    if (carried === undefined) {
      // A carry that failed is tried again by the next call, which fails as visibly until it succeeds.
      carried = carryLegacy(storage, domainId, scope).catch((error: unknown) => {
        this.carried.delete(key);
        throw error;
      });
      this.carried.set(key, carried);
    }
    await carried;
    return storage;
  }
}

/** Refuses an id or key outside its format, naming which. */
function checked(domainId: string, scope: Scope, key: string): void {
  if (typeof domainId !== "string" || !FORMATS.id.test(domainId)) throw new Refusal("domain_build_state.scope_invalid", "domainId");
  if (typeof scope?.projectId !== "string" || !FORMATS.id.test(scope.projectId)) throw new Refusal("domain_build_state.scope_invalid", "projectId");
  if (typeof scope.flowId !== "string" || !FORMATS.id.test(scope.flowId)) throw new Refusal("domain_build_state.scope_invalid", "flowId");
  if (scope.buildId !== undefined && (typeof scope.buildId !== "string" || !FORMATS.id.test(scope.buildId))) throw new Refusal("domain_build_state.scope_invalid", "buildId");
  if (typeof key !== "string" || !FORMATS.key.test(key)) throw new Refusal("domain_build_state.key_invalid", "key");
}

function checkedBuild(build: Build): void {
  if (typeof build?.projectId !== "string" || !FORMATS.id.test(build.projectId)) throw new Refusal("domain_build_state.scope_invalid", "projectId");
  if (typeof build.flowId !== "string" || !FORMATS.id.test(build.flowId)) throw new Refusal("domain_build_state.scope_invalid", "flowId");
  if (typeof build.buildId !== "string" || !FORMATS.id.test(build.buildId)) throw new Refusal("domain_build_state.scope_invalid", "buildId");
}

function nameOf(domainId: string, scope: Scope, key: string): { domainId: string; buildId: string | null; key: string } {
  return { domainId, buildId: scope.buildId ?? null, key };
}

/**
 * The SQLite layout the storage root owning `projectsRoot` keeps its program
 * state in, or undefined for the file layout: the same reading of the root's
 * `config.json` and the same id prefixes `ProgramJsonStore` uses.
 */
function rowsLayoutOf(projectsRoot: string): AutomationStudioDomainBuildStateRowsLayout | undefined {
  const root = programStateRoot(path.resolve(projectsRoot));
  if (root === null || (root.config as { layoutVersion?: unknown } | null)?.layoutVersion !== 2) return undefined;
  const relative = `${path.relative(root.dir, path.resolve(projectsRoot)).replaceAll("\\", "/")}/`;
  if (relative.startsWith("programs/")) return { rootDir: root.dir, kind: "program.state", prefix: "programs/" };
  if (relative.startsWith("artifacts/automation-studio/")) return { rootDir: root.dir, kind: "automation.state", prefix: "artifacts/automation-studio/" };
  return undefined;
}

/** One build, its project and Flow folded as their directories are (`./storage/memory.ts`). */
function buildKey(build: Build): string {
  return JSON.stringify([safeSegment(build.projectId), safeSegment(build.flowId), build.buildId]);
}
