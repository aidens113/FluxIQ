// The datasets pipeline sinks store belong to the runs that stored them (`../datasets.ts`, t1131 finding 10), are sealed
// while their run goes on and written where they stay only once it has withheld all it met (B-2), and are read by a run
// only where its caller may see the run that stored them, in its project.
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPipelineDatasets } from "../datasets.ts";

const MANY = 300;
const SECRET = "clockm-secret";
const NONE_MET = (): string[] => [];
const cleanups: string[] = [];
afterEach(async () => { for (const dir of cleanups.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 }); });

/** A Core that writes its runs down in `dir`: `runs` are those it keeps, `sees` says which run may read which (every one, unless given). */
async function records(sees: (readerRunId: string, runId: string) => boolean = () => true) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pipeline-datasets-"));
  cleanups.push(dir);
  const runs = new Set<string>();
  const onDisk = async (): Promise<string> => (await Promise.all((await readdir(dir)).map((file) => readFile(path.join(dir, file), "utf8")))).join("\n");
  return { dir, runs, onDisk, open: () => createPipelineDatasets({ readable: (reader, runId) => runs.has(runId) && sees(reader, runId), fileOf: (runId, name) => (runs.has(runId) ? path.join(dir, `${runId}.${name}.json`) : undefined) }) };
}

/** This process's own directory of sealed files (`../../../answer-first/held-evidence/sealed-directory.ts`). */
const OWN = new RegExp(`^fluxiq-evidence-[0-9a-f]{16}-${process.pid}-`, "u");

/** Every file this process has put away sealed, by its path. */
function putAway(): string[] {
  return readdirSync(os.tmpdir()).filter((name) => OWN.test(name)).flatMap((directory) => readdirSync(path.join(os.tmpdir(), directory)).map((file) => path.join(os.tmpdir(), directory, file)));
}

describe("the datasets a pipeline run stored", () => {
  it("t1131 finding 10: are read for as long as Core keeps the run, however many runs stored one since and after a restart", async () => {
    const { runs, open } = await records();
    const datasets = open();
    const refs = [];
    for (let at = 0; at < MANY; at += 1) {
      runs.add(`fnr-${at}`);
      refs.push(await datasets.writerFor(`fnr-${at}`, NONE_MET)("report", [{ at }]));
      await datasets.ended(`fnr-${at}`);
    }
    const again = open();
    for (const [at, ref] of refs.entries()) {
      expect(await datasets.readerFor("fnr-0")(ref)).toEqual([{ at }]);
      expect(await again.readerFor("fnr-0")(ref)).toEqual([{ at }]);
    }
    // Each of the runs is put away, written where it stays and read twice: some thousand turns of the disk.
  }, 120_000);

  it("t1131 finding 10: are not given once Core no longer keeps the run, and none is stored for a run it does not keep", async () => {
    const { runs, open } = await records();
    const datasets = open();
    runs.add("fnr-1");
    const ref = await datasets.writerFor("fnr-1", NONE_MET)("report", [{ at: 1 }]);
    await datasets.ended("fnr-1");
    runs.delete("fnr-1");
    await expect(datasets.readerFor("fnr-2")(ref)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
    await expect(datasets.writerFor("fnr-1", NONE_MET)("report", [{ at: 2 }])).rejects.toMatchObject({ code: "pipeline.dataset_not_stored" });
    await expect(datasets.readerFor("fnr-2")({ datasetId: "no-run-of-ours" })).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
  });

  it("B-2: nothing of a dataset is in the project, or readable anywhere on disk, while its run goes on", async () => {
    const { runs, onDisk, open } = await records();
    const datasets = open();
    runs.add("fnr-1");
    await datasets.writerFor("fnr-1", NONE_MET)("early", [{ user: "ann", password: SECRET }]);
    expect(await onDisk()).toBe("");
    const sealed = putAway().map((file) => readFileSync(file));
    expect(sealed.length).toBeGreaterThan(0);
    for (const bytes of sealed) expect(bytes.includes(SECRET) || bytes.includes("ann")).toBe(false);
  });

  it("B-2: a value the run met after a sink stored it is withheld from every read from then on, and is never written where the dataset stays", async () => {
    const { runs, onDisk, open } = await records();
    const datasets = open();
    runs.add("fnr-1");
    const met: string[] = [];
    const ref = await datasets.writerFor("fnr-1", () => met)("early", [{ user: "ann", password: SECRET }]);
    expect(await datasets.readerFor("fnr-1")(ref)).toEqual([{ user: "ann", password: SECRET }]);
    met.push(SECRET);
    expect(await datasets.readerFor("fnr-1")(ref)).toEqual([{ user: "ann", password: "[withheld]" }]);
    await datasets.ended("fnr-1");
    expect(await onDisk()).toContain("ann");
    expect(await onDisk()).not.toContain(SECRET);
    expect(await datasets.readerFor("fnr-1")(ref)).toEqual([{ user: "ann", password: "[withheld]" }]);
    expect(await open().readerFor("fnr-1")(ref)).toEqual([{ user: "ann", password: "[withheld]" }]);
  });

  it("B-2: a process that ends before the run does leaves nothing of the run's datasets for the next to read", async () => {
    const { runs, onDisk, open } = await records();
    runs.add("fnr-1");
    const ref = await open().writerFor("fnr-1", NONE_MET)("early", [{ user: "ann", password: SECRET }]);
    // The next Core, which knows nothing the run met.
    const next = open();
    await next.ended("fnr-1");
    expect(await onDisk()).toBe("");
    await expect(next.readerFor("fnr-1")(ref)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
  });

  it("B-2: a run reads only what a run its caller may see stored, in its project; any other reads as a dataset nobody holds", async () => {
    const { runs, open } = await records((reader, runId) => reader === runId || (reader === "fnr-friend" && runId === "fnr-1"));
    const datasets = open();
    for (const runId of ["fnr-1", "fnr-friend", "fnr-other"]) runs.add(runId);
    const going = await datasets.writerFor("fnr-1", NONE_MET)("early", [{ at: 1 }]);
    await expect(datasets.readerFor("fnr-other")(going)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
    expect(await datasets.readerFor("fnr-friend")(going)).toEqual([{ at: 1 }]);
    await datasets.ended("fnr-1");
    await expect(datasets.readerFor("fnr-other")(going)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
    // A ref another run wrote down names the dataset's run by its id, not by what the ref says of it.
    await expect(datasets.readerFor("fnr-other")({ ...going, runId: "fnr-other" })).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
    expect(await datasets.readerFor("fnr-friend")(going)).toEqual([{ at: 1 }]);
    expect(await datasets.readerFor("fnr-1")(going)).toEqual([{ at: 1 }]);
  });

  it("B-2: a dataset put away whose file is gone says so, as it is read and as the run ends, and is never read as empty", async () => {
    const { runs, onDisk, open } = await records();
    const datasets = open();
    runs.add("fnr-1");
    const kept = await datasets.writerFor("fnr-1", NONE_MET)("kept", [{ at: 1 }]);
    const before = new Set(putAway());
    const lost = await datasets.writerFor("fnr-1", NONE_MET)("lost", [{ at: 2 }]);
    // A cleaner of temporary files takes the file the second one was put in.
    for (const file of putAway()) if (!before.has(file)) rmSync(file);
    await expect(datasets.readerFor("fnr-1")(lost)).rejects.toMatchObject({ code: "pipeline.dataset_not_held" });
    await expect(datasets.ended("fnr-1")).rejects.toMatchObject({ code: "pipeline.dataset_not_held", message: expect.stringContaining("fnr-1.lost") });
    expect(await datasets.readerFor("fnr-1")(kept)).toEqual([{ at: 1 }]);
    expect(await onDisk()).not.toContain("\"at\":2");
    await expect(datasets.readerFor("fnr-1")(lost)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
  });

  it("t1131 finding 10: are kept in memory as long as the runs are where Core writes none down, withheld the same way", async () => {
    const datasets = createPipelineDatasets({ readable: (reader) => reader !== "fnr-stranger" });
    const refs = [];
    for (let at = 0; at < MANY; at += 1) {
      refs.push(await datasets.writerFor(`fnr-${at}`, NONE_MET)("report", [{ at }]));
      if (at % 2 === 0) await datasets.ended(`fnr-${at}`);
    }
    for (const [at, ref] of refs.entries()) expect(await datasets.readerFor("fnr-0")(ref)).toEqual([{ at }]);
    await expect(datasets.readerFor("fnr-stranger")(refs[0]!)).rejects.toMatchObject({ code: "pipeline.unknown_dataset" });
    const met: string[] = [];
    const ref = await datasets.writerFor("fnr-secret", () => met)("early", [{ user: "ann", password: SECRET }]);
    const other = await datasets.writerFor("fnr-other", NONE_MET)("untouched", [{ password: SECRET }]);
    met.push(SECRET);
    expect(await datasets.readerFor("fnr-0")(ref)).toEqual([{ user: "ann", password: "[withheld]" }]);
    await datasets.ended("fnr-secret");
    await datasets.ended("fnr-other");
    expect(await datasets.readerFor("fnr-0")(ref)).toEqual([{ user: "ann", password: "[withheld]" }]);
    expect(await datasets.readerFor("fnr-0")(other)).toEqual([{ password: SECRET }]);
  });
});
