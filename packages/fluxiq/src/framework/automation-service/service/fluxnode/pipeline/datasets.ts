import { createHash } from "node:crypto";
import type { DatasetRef } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import { ProgramJsonStore } from "../../../../persistence/program-state/storage.ts";
import { PipelineError, type PipelineDatasetReader, type PipelineDatasetWriter } from "../../pipelines/index.ts";
import { fluxNodeWithheldRecords } from "../secrets/index.ts";

const UNSAFE = /[^A-Za-z0-9._:-]/gu;
const KIND = "fluxnode_pipeline_dataset";

type Stored = { kind: typeof KIND; version: 1; runId: string; datasetId: string; rows: JsonObject[] };

/**
 * The datasets pipeline sinks store, and the readers a source or join reads them with. A run owns the datasets it stored
 * (t1131 finding 10): they are kept beside its record in its project, and are read for as long as Core keeps the run.
 * Where Core keeps its runs in memory, so are they, as long as those.
 */
export type PipelineDatasets = {
  writerFor: (runId: string) => PipelineDatasetWriter;
  read: PipelineDatasetReader;
  /** Withholds secret values from every dataset this run stored, including those stored before the value was met. */
  withhold: (runId: string, secrets: readonly string[]) => Promise<void>;
};

/** `recordOf`: the file a run's record keeps `name` in beside it, or none where Core holds no such run. Absent, nothing is written down. */
export function createPipelineDatasets(recordOf?: (runId: string, name: string) => string | undefined): PipelineDatasets {
  const inMemory = new Map<string, Stored>();
  /** What each run stored in this process, until what it met is withheld from it: that is asked once, as the run ends. */
  const storedBy = new Map<string, Set<string>>();
  const storeOf = (runId: string, datasetId: string): ProgramJsonStore<JsonObject> | undefined => {
    const file = recordOf?.(runId, `dataset.${createHash("sha256").update(datasetId).digest("hex")}`);
    return file === undefined ? undefined : new ProgramJsonStore<JsonObject>(file, () => ({}));
  };
  const write = async (stored: Stored): Promise<void> => {
    if (!recordOf) {
      inMemory.set(stored.datasetId, stored);
      return;
    }
    const store = storeOf(stored.runId, stored.datasetId);
    if (!store) throw new PipelineError("pipeline.dataset_not_stored", `This engine holds no run "${stored.runId}" to keep the dataset "${stored.datasetId}" with.`);
    await store.write(JSON.parse(JSON.stringify(stored)) as JsonObject);
  };
  const held = async (datasetId: string): Promise<Stored | undefined> => {
    if (!recordOf) return inMemory.get(datasetId);
    // A dataset's id begins with its run's, which holds no dot.
    const stored = (await storeOf(datasetId.split(".", 1)[0]!, datasetId)?.read()) as Partial<Stored> | undefined;
    return stored?.kind === KIND && stored.datasetId === datasetId && Array.isArray(stored.rows) ? (stored as Stored) : undefined;
  };
  return {
    writerFor: (runId) => async (name, records): Promise<DatasetRef> => {
      const datasetId = `${runId}.${name}`.replace(UNSAFE, "_").slice(0, 128);
      await write({ kind: KIND, version: 1, runId, datasetId, rows: records.map((record) => ({ ...record })) });
      storedBy.set(runId, (storedBy.get(runId) ?? new Set()).add(datasetId));
      return { datasetId, runId, name: name.slice(0, 200), rowCount: records.length };
    },
    read: async (dataset) => {
      const stored = await held(dataset.datasetId);
      if (!stored) throw new PipelineError("pipeline.unknown_dataset", `This engine holds no dataset "${dataset.datasetId}".`);
      return stored.rows.map((row) => ({ ...row }));
    },
    withhold: async (runId, secrets) => {
      const datasetIds = storedBy.get(runId) ?? [];
      storedBy.delete(runId);
      if (!secrets.length) return;
      for (const datasetId of datasetIds) {
        const stored = await held(datasetId);
        if (stored) await write({ ...stored, rows: fluxNodeWithheldRecords(stored.rows, secrets) });
      }
    }
  };
}
