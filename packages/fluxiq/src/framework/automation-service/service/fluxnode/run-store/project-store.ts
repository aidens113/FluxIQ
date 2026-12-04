// The run store that survives a restart (`./store.ts`; t1114 I-2): each run's record is kept in the project
// its Flow lives in -- its home project, or the owner project "FluxNodes" -- through the project's program
// state (`ProgramJsonStore`, which writes into the project's own database where the project has one, else a
// file in its directory). A project's runs are listed in its run index, and the projects that hold any are
// listed in the owner project, so `load` finds every run again.
//
// - **Order.** Saves of one run land in the order made. A save made while another of the same run waits to be
//   written replaces it, so a run telling many events writes its newest record, not each one in turn.
// - **What is kept.** The newest 5,000 runs per project are listed, and every run a person or program can still go on
//   with (no result yet, or a result that holds a resume handle) stays listed however old; an older ended run's
//   record stays where it is but is no longer read back (t1131 finding 16).
// - **A record that does not read** fails `load`, so the service refuses with `internal` until it is repaired: a run
//   is never read as absent. An index naming a run whose record is missing (an empty document) leaves that run out.

import type { JsonObject } from "../../../../../core/index.ts";
import { ProgramJsonStore, safeSegment } from "../../../../persistence/program-state/storage.ts";
import type { AutomationStudioService } from "../../../service.ts";
import { fluxNodeRunCanGoOn } from "./can-go-on.ts";
import { keptFluxNodeRuns } from "./kept-runs.ts";
import type { FluxNodeRunRecord } from "./record.ts";
import type { FluxNodeRunStore } from "./store.ts";

type Index = { kind: "fluxnode_run_index"; version: 1; runIds: string[]; /** The listed runs that can still be gone on with. */ open?: string[] };
type Projects = { kind: "fluxnode_run_projects"; version: 1; projects: string[] };
type Queued = { record: FluxNodeRunRecord; done: Promise<void> };

/**
 * `locator`: the owner project, where the list of projects holding runs is kept: `find` answers it only when it
 * exists (reading never makes it, so a fresh engine's first read leaves no project behind), `make` finds or makes it.
 */
export function createProjectFluxNodeRunStore(service: Pick<AutomationStudioService, "projectPaths" | "projects">, locator: { find(): Promise<string | undefined>; make(): Promise<string> }): FluxNodeRunStore {
  const file = (projectId: string, ...parts: string[]): string => service.projectPaths.projectFile(projectId, "fluxnode", ...parts);
  const indexOf = (projectId: string) => new ProgramJsonStore<Index>(file(projectId, "runs", "index.json"), () => ({ kind: "fluxnode_run_index", version: 1, runIds: [] }));
  const projectsOf = (projectId: string) => new ProgramJsonStore<Projects>(file(projectId, "run-projects.json"), () => ({ kind: "fluxnode_run_projects", version: 1, projects: [] }));
  const recordOf = (projectId: string, runId: string) => new ProgramJsonStore<JsonObject>(file(projectId, "runs", `${safeSegment(runId)}.json`), () => ({}));
  const listed = new Set<string>();
  /** Whether each run listed can still be gone on with, as its index says. */
  const open = new Map<string, boolean>();
  const waiting = new Map<string, Queued>();
  const writing = new Map<string, Promise<void>>();

  /** Lists the run in its project's index, and the project in the owner project's list, once per run. */
  const list = async (record: FluxNodeRunRecord): Promise<void> => {
    const { projectId } = record.target;
    const key = JSON.stringify([projectId, record.runId]);
    if (listed.has(key)) return;
    // The project is named in the owner project's list before its index names the run, so a run listed is always found.
    const owner = await locator.make();
    if (owner !== projectId) await projectsOf(owner).update((held) => (held.projects.includes(projectId) ? held : { ...held, projects: [...held.projects, projectId] }));
    await service.projects.ensureProjectStructure(projectId);
    await indexOf(projectId).update((index) => ({ ...index, runIds: keptFluxNodeRuns([...index.runIds.filter((runId) => runId !== record.runId), record.runId], new Set(index.open), record.runId) }));
    listed.add(key);
  };

  /** Notes in the project's index whether the run can still be gone on with, when that has changed. */
  const track = async (record: FluxNodeRunRecord): Promise<void> => {
    const key = JSON.stringify([record.target.projectId, record.runId]);
    const goesOn = fluxNodeRunCanGoOn(record);
    if ((open.get(key) ?? false) === goesOn) return;
    await indexOf(record.target.projectId).update((index) => ({ ...index, open: [...(index.open ?? []).filter((runId) => runId !== record.runId), ...(goesOn ? [record.runId] : [])] }));
    open.set(key, goesOn);
  };

  const write = async (record: FluxNodeRunRecord): Promise<void> => {
    await list(record);
    await track(record);
    await recordOf(record.target.projectId, record.runId).write(JSON.parse(JSON.stringify(record)) as JsonObject);
  };

  return {
    async load() {
      const owner = await locator.find();
      // No owner project means no run was ever written here: every save lists its project there first.
      if (owner === undefined) return [];
      const projects = [...new Set([owner, ...(await projectsOf(owner).read()).projects])];
      const records: FluxNodeRunRecord[] = [];
      for (const projectId of projects) {
        const index = await indexOf(projectId).read();
        for (const runId of index.runIds) {
          const stored = await recordOf(projectId, runId).read();
          // The empty document is a record never written (its run was listed as it started): there is no run to read.
          if (Object.keys(stored).length === 0) continue;
          if (!isRecord(stored, runId)) throw new Error(`The stored record of FluxNode run ${runId} in project ${projectId} does not read as a run.`);
          records.push(stored);
          listed.add(JSON.stringify([projectId, runId]));
          open.set(JSON.stringify([projectId, runId]), (index.open ?? []).includes(runId));
        }
      }
      return records;
    },
    save(record) {
      const queued = waiting.get(record.runId);
      if (queued) {
        queued.record = structuredClone(record);
        return queued.done;
      }
      const entry: Queued = { record: structuredClone(record), done: Promise.resolve() };
      const before = writing.get(record.runId) ?? Promise.resolve();
      entry.done = before.then(async () => {
        waiting.delete(record.runId);
        await write(entry.record);
      });
      waiting.set(record.runId, entry);
      const settled = entry.done.then(() => undefined, () => undefined);
      writing.set(record.runId, settled);
      void settled.then(() => { if (writing.get(record.runId) === settled) writing.delete(record.runId); });
      return entry.done;
    }
  };
}

function isRecord(value: JsonObject, runId: string): value is JsonObject & FluxNodeRunRecord {
  return value.kind === "fluxnode_run" && value.schemaVersion === 1 && value.runId === runId && Array.isArray(value.events) && typeof value.target === "object" && value.target !== null;
}
