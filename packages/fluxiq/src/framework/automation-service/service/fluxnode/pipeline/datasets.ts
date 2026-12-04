// The datasets pipeline sinks store, and the readers a source or join reads them with (t1131 finding 10, B-2).
//
// - **A run owns the datasets it stored.** They are kept beside its record in its project, and are read for as long as
//   Core keeps the run. Where Core keeps its runs in memory, so are they, as long as those.
// - **While the run goes on they are sealed.** A value becomes one of the run's secrets when a record field gives it to
//   a mapped call, which can be after a sink stored the record. So until the run's work is over a dataset is nowhere in
//   its project: it is in a file this process alone can open (`../../answer-first/held-evidence/sealed-files.ts`),
//   withheld by what the run had met as it was written, and again, by what the run has met by then, each time it is read.
// - **When the run's work is over** each dataset it stored is withheld by everything the run met and only then written
//   where it stays, so nothing at rest holds a value the run met. A process that ends first leaves none of them at rest:
//   the run carried on stores its own.
// - **Who reads.** A run reads the datasets of a run its own caller may see, in its own project (`readable`). Any
//   other reads as a dataset this engine does not hold.

import { createHash } from "node:crypto";
import type { DatasetRef } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import { ProgramJsonStore } from "../../../../persistence/program-state/storage.ts";
import { AutomationStudioAnswerFirstSealedFiles } from "../../answer-first/held-evidence/index.ts";
import { PipelineError, type PipelineDatasetReader, type PipelineDatasetWriter } from "../../pipelines/index.ts";
import { fluxNodeWithheldRecords } from "../secrets/index.ts";

const UNSAFE = /[^A-Za-z0-9._:-]/gu;
const KIND = "fluxnode_pipeline_dataset";

type Stored = { kind: typeof KIND; version: 1; runId: string; datasetId: string; rows: JsonObject[] };
/** A run going on in this process that stored a dataset: which ones, how the values it has met are read, and the datasets themselves where Core writes nothing down. */
type GoingOn = { datasetIds: Set<string>; met: () => readonly string[]; inMemory: Map<string, Stored> };

export type PipelineDatasets = {
  /** The writer of one run's sinks. `met` reads the secret values the run has met, as they stand when asked. */
  writerFor: (runId: string, met: () => readonly string[]) => PipelineDatasetWriter;
  /** The reader of one run's sources and joins (header, "Who reads"). */
  readerFor: (runId: string) => PipelineDatasetReader;
  /** The run's work is over: each dataset it stored is withheld by all it met, and then written where it stays. */
  ended: (runId: string) => Promise<void>;
};

export type PipelineDatasetRuns = {
  /** Whether the run `readerRunId` may read what the run `runId` stored: its caller may see that run, and it is in its project. */
  readable: (readerRunId: string, runId: string) => boolean;
  /** The file a run's record keeps `name` in beside it, or none where Core holds no such run. Absent, nothing is written down. */
  fileOf?: ((runId: string, name: string) => string | undefined) | undefined;
};

export function createPipelineDatasets(runs: PipelineDatasetRuns): PipelineDatasets {
  const { fileOf } = runs;
  const sealed = new AutomationStudioAnswerFirstSealedFiles();
  const goingOn = new Map<string, GoingOn>();
  /** Where Core writes nothing down: the datasets of the runs whose work is over. */
  const inMemory = new Map<string, Stored>();
  const sealedName = (datasetId: string): string => JSON.stringify(["pipeline_dataset", datasetId]);
  const storeOf = (runId: string, datasetId: string): ProgramJsonStore<JsonObject> | undefined => {
    const file = fileOf?.(runId, `dataset.${createHash("sha256").update(datasetId).digest("hex")}`);
    return file === undefined ? undefined : new ProgramJsonStore<JsonObject>(file, () => ({}));
  };
  const notStored = (runId: string, datasetId: string): PipelineError => new PipelineError("pipeline.dataset_not_stored", `This engine holds no run "${runId}" to keep the dataset "${datasetId}" with.`);
  /** A dataset of a run going on, as it was last written, or none where the file it was put in is no longer there. */
  const putAway = (run: GoingOn, datasetId: string): Stored | undefined => {
    if (!fileOf) return run.inMemory.get(datasetId);
    const text = sealed.read(sealedName(datasetId));
    return text === undefined ? undefined : (JSON.parse(text) as Stored);
  };
  const atRest = async (runId: string, datasetId: string): Promise<Stored | undefined> => {
    if (!fileOf) return inMemory.get(datasetId);
    const stored = (await storeOf(runId, datasetId)?.read()) as Partial<Stored> | undefined;
    return stored?.kind === KIND && stored.datasetId === datasetId && Array.isArray(stored.rows) ? (stored as Stored) : undefined;
  };
  const writeAtRest = async (stored: Stored): Promise<void> => {
    if (!fileOf) {
      inMemory.set(stored.datasetId, stored);
      return;
    }
    const store = storeOf(stored.runId, stored.datasetId);
    if (!store) throw notStored(stored.runId, stored.datasetId);
    await store.write(JSON.parse(JSON.stringify(stored)) as JsonObject);
  };
  return {
    writerFor: (runId, met) => async (name, records): Promise<DatasetRef> => {
      const datasetId = `${runId}.${name}`.replace(UNSAFE, "_").slice(0, 128);
      if (fileOf && storeOf(runId, datasetId) === undefined) throw notStored(runId, datasetId);
      const run = goingOn.get(runId) ?? { datasetIds: new Set<string>(), met, inMemory: new Map<string, Stored>() };
      const stored: Stored = { kind: KIND, version: 1, runId, datasetId, rows: fluxNodeWithheldRecords(records.map((record) => ({ ...record })), met()) };
      if (fileOf) await sealed.write(sealedName(datasetId), JSON.stringify(stored));
      else run.inMemory.set(datasetId, stored);
      run.datasetIds.add(datasetId);
      goingOn.set(runId, run);
      return { datasetId, runId, name: name.slice(0, 200), rowCount: records.length };
    },
    readerFor: (readerRunId) => async (dataset) => {
      const unknown = new PipelineError("pipeline.unknown_dataset", `This engine holds no dataset "${dataset.datasetId}".`);
      // A dataset's id begins with its run's, which holds no dot.
      const runId = dataset.datasetId.split(".", 1)[0]!;
      if (!runs.readable(readerRunId, runId)) throw unknown;
      const run = goingOn.get(runId);
      if (run?.datasetIds.has(dataset.datasetId)) {
        const stored = putAway(run, dataset.datasetId);
        if (!stored) throw notHeld([dataset.datasetId], "goes");
        return fluxNodeWithheldRecords(stored.rows.map((row) => ({ ...row })), run.met());
      }
      const stored = await atRest(runId, dataset.datasetId);
      if (!stored) throw unknown;
      return stored.rows.map((row) => ({ ...row }));
    },
    ended: async (runId) => {
      const run = goingOn.get(runId);
      if (!run) return;
      const met = run.met();
      const gone: string[] = [];
      try {
        for (const datasetId of run.datasetIds) {
          const stored = putAway(run, datasetId);
          if (stored) await writeAtRest({ ...stored, rows: fluxNodeWithheldRecords(stored.rows, met) });
          else gone.push(datasetId);
        }
      } finally {
        // Whatever came of it, nothing of the run stays put away: its work here is over.
        goingOn.delete(runId);
        if (fileOf) await Promise.all([...run.datasetIds].map((datasetId) => sealed.remove(sealedName(datasetId))));
      }
      if (gone.length > 0) throw notHeld(gone, "went");
    }
  };
}

/** What was put away while its run went on is no longer there to be read: said, never read as an empty dataset. */
function notHeld(datasetIds: readonly string[], when: "goes" | "went"): PipelineError {
  const which = datasetIds.map((datasetId) => `"${datasetId}"`).join(", ");
  return new PipelineError("pipeline.dataset_not_held", `What the run stored as ${which} was put away while the run ${when} on, and the file it was put in is no longer there${when === "went" ? ", so it was not kept" : ""}.`);
}
