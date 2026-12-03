// The datasets pipeline sinks store belong to the runs that stored them (`../datasets.ts`, t1131 finding 10).
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPipelineDatasets } from "../datasets.ts";

const MANY = 300;
const cleanups: string[] = [];
afterEach(async () => { for (const dir of cleanups.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 }); });

async function records() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pipeline-datasets-"));
  cleanups.push(dir);
  const runs = new Set<string>();
  return { dir, runs, open: () => createPipelineDatasets((runId, name) => (runs.has(runId) ? path.join(dir, `${runId}.${name}.json`) : undefined)) };
}

describe("the datasets a pipeline run stored", () => {
  it("t1131 finding 10: are read for as long as Core keeps the run, however many runs stored one since and after a restart", async () => {
    const { runs, open } = await records();
    const datasets = open();
    const refs = [];
    for (let at = 0; at < MANY; at += 1) {
      runs.add(`fnr-${at}`);
      refs.push(await datasets.writerFor(`fnr-${at}`)("report", [{ at }]));
    }
    const again = open();
    for (const [at, ref] of refs.entries()) {
      expect(await datasets.read(ref)).toEqual([{ at }]);
      expect(await again.read(ref)).toEqual([{ at }]);
    }
  });

  it("t1131 finding 10: are not given once Core no longer keeps the run, and none is stored for a run it does not keep", async () => {
    const { runs, open } = await records();
    const datasets = open();
    runs.add("fnr-1");
    const ref = await datasets.writerFor("fnr-1")("report", [{ at: 1 }]);
    runs.delete("fnr-1");
    await expect(datasets.read(ref)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
    await expect(datasets.writerFor("fnr-1")("report", [{ at: 2 }])).rejects.toMatchObject({ code: "pipeline.dataset_not_stored" });
    await expect(datasets.read({ datasetId: "no-run-of-ours" })).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
  });

  it("t1131 finding 10: hold none of a secret value the run met, those stored before it too, on disk as read", async () => {
    const { dir, runs, open } = await records();
    const datasets = open();
    runs.add("fnr-1");
    const ref = await datasets.writerFor("fnr-1")("early", [{ user: "ann", password: "clockm-secret" }]);
    await datasets.withhold("fnr-1", ["clockm-secret"]);
    expect(await datasets.read(ref)).toEqual([{ user: "ann", password: "[withheld]" }]);
    for (const name of await readdir(dir)) expect(await readFile(path.join(dir, name), "utf8")).not.toContain("clockm-secret");
  });

  it("t1131 finding 10: are kept in memory as long as the runs are where Core writes none down", async () => {
    const datasets = createPipelineDatasets();
    const refs = [];
    for (let at = 0; at < MANY; at += 1) refs.push(await datasets.writerFor(`fnr-${at}`)("report", [{ at }]));
    for (const [at, ref] of refs.entries()) expect(await datasets.read(ref)).toEqual([{ at }]);
  });
});
