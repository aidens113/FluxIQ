// @fluxiq-test-group real-sql
// The durable state a domain keeps per build or per Flow, on disk under the
// Flow and in memory without a root (t728): one record per value, with no
// bound on its size, its keys or a Flow's builds, and a build's values gone
// once the build has ended (t1124).

import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { JsonValue } from "../../../../core/index.ts";
import { AutomationStudioProjectPaths } from "../../../../framework/automation-service/service/paths/index.ts";
import { AutomationStudioDomainBuildStateStore } from "../store.ts";

const refusedWith = (code: string) => expect.objectContaining({ name: "AutomationStudioDomainBuildStateRefusal", code });
const build = { projectId: "project.1", flowId: "flow.1", buildId: "build.1" };
const flow = { projectId: "project.1", flowId: "flow.1" };

/** Every store a test opened, closed before its root is removed: in the SQLite layout each keeps a connection between operations. */
const opened: AutomationStudioDomainBuildStateStore[] = [];

function storeAt(root: string | undefined): AutomationStudioDomainBuildStateStore {
  const projects = new AutomationStudioProjectPaths(root ? path.join(root, "programs", "automation-studio", "projects") : undefined);
  const store = new AutomationStudioDomainBuildStateStore(() => projects);
  opened.push(store);
  return store;
}

async function withRoot(sqlite: boolean, run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-domain-build-state-"));
  try {
    if (sqlite) await writeFile(path.join(root, "config.json"), JSON.stringify({ layoutVersion: 2 }));
    await run(root);
  } finally {
    await Promise.all(opened.splice(0).map((store) => store.close()));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  }
}

function flowDirectory(root: string): string {
  return path.join(root, "programs", "automation-studio", "projects", "project.1", "flows", "flow.1", "domain-build-state");
}

// Each case runs in memory, on disk in files, and on disk in a storage root's SQLite layout.
const layouts = [["memory", undefined], ["files", false], ["SQLite", true]] as const;

async function inEach(sqlite: boolean | undefined, run: (fresh: () => AutomationStudioDomainBuildStateStore) => Promise<void>): Promise<void> {
  if (sqlite === undefined) {
    const store = storeAt(undefined);
    await run(() => store);
    return;
  }
  await withRoot(sqlite, async (root) => run(() => storeAt(root)));
}

describe.each([false, true])("the domain build state on disk (SQLite=%s)", (sqlite) => {
  it("is read back by a fresh store: a restarted host remembers", async () => {
    await withRoot(sqlite, async (root) => {
      await storeAt(root).put("warehouse", build, "arrived", true);
      await storeAt(root).put("warehouse", flow, "cleared", ["ref.1", "ref.2"]);
      const fresh = storeAt(root);
      expect(await fresh.get("warehouse", build, "arrived")).toBe(true);
      expect(await fresh.get("warehouse", flow, "cleared")).toEqual(["ref.1", "ref.2"]);
      // Another build, another domain and another Flow see none of it.
      expect(await fresh.get("warehouse", { ...build, buildId: "build.2" }, "arrived")).toBeUndefined();
      expect(await fresh.get("ledger", build, "arrived")).toBeUndefined();
      expect(await fresh.get("warehouse", { ...build, flowId: "flow.2" }, "arrived")).toBeUndefined();
      expect(await fresh.drop("warehouse", build, "arrived")).toBe(true);
      expect(await storeAt(root).get("warehouse", build, "arrived")).toBeUndefined();
    });
  });

  it("keeps every one of many concurrent writes", async () => {
    await withRoot(sqlite, async (root) => {
      const store = storeAt(root);
      await Promise.all(Array.from({ length: 12 }, (_, index) => store.put("warehouse", build, `k${index}`, index)));
      const values = await Promise.all(Array.from({ length: 12 }, (_, index) => storeAt(root).get("warehouse", build, `k${index}`)));
      expect(values).toEqual(Array.from({ length: 12 }, (_, index) => index));
    });
  });

  it("carries a Flow's values out of the document a domain kept before t1124, and lets the old builds go", async () => {
    await withRoot(sqlite, async (root) => {
      const legacy = { schemaVersion: 1, domainId: "warehouse", sequence: 3, flow: { values: { cleared: ["ref.1"], newer: "old" }, written: 2 }, builds: { "build.0": { values: { arrived: true }, written: 1 } } };
      // Written as the store before t1124 wrote it, through the same program-state envelope.
      const { ProgramJsonStore } = await import("../../../../framework/persistence/program-state/storage.ts");
      await new ProgramJsonStore(path.join(flowDirectory(root), "warehouse.json"), () => ({})).write(legacy);
      // A key written since is newer than the document's copy of it.
      const store = storeAt(root);
      await storeAt(root).put("ledger", flow, "unrelated", 1);
      expect(await store.get("warehouse", flow, "cleared")).toEqual(["ref.1"]);
      await store.put("warehouse", flow, "newer", "new");
      const fresh = storeAt(root);
      expect(await fresh.get("warehouse", flow, "newer")).toBe("new");
      expect(await fresh.get("warehouse", flow, "cleared")).toEqual(["ref.1"]);
      expect(await fresh.get("warehouse", { ...flow, buildId: "build.0" }, "arrived")).toBeUndefined();
      expect(await new ProgramJsonStore(path.join(flowDirectory(root), "warehouse.json"), () => ({})).read()).toEqual({});
    });
  });
});

describe.each(layouts)("what a build keeps (%s)", (_name, sqlite) => {
  it("a 1 MiB value round-trips whole", async () => {
    await inEach(sqlite, async (fresh) => {
      const value = { page: "p".repeat(1024 * 1024), rows: Array.from({ length: 2_000 }, (_, index) => [index, `row ${index}`]) };
      await fresh().put("warehouse", build, "numbering", value);
      expect(await fresh().get("warehouse", build, "numbering")).toEqual(value);
    });
  });

  it("200 keys in one build are each kept, and writing one leaves the others as they were", async () => {
    await inEach(sqlite, async (fresh) => {
      const store = fresh();
      for (let index = 0; index < 200; index += 1) await store.put("warehouse", build, `k${index}`, { index, text: "x".repeat(2_000) });
      await store.put("warehouse", build, "k7", "replaced");
      const read = fresh();
      for (let index = 0; index < 200; index += 1) expect(await read.get("warehouse", build, `k${index}`)).toEqual(index === 7 ? "replaced" : { index, text: "x".repeat(2_000) });
    });
  });

  it("40 builds of one Flow are every one kept while they run", async () => {
    await inEach(sqlite, async (fresh) => {
      const store = fresh();
      for (let index = 0; index < 40; index += 1) await store.put("warehouse", { ...build, buildId: `build.${index}` }, "arrived", index);
      // The first build written is still there after 39 more.
      for (let index = 0; index < 40; index += 1) expect(await store.get("warehouse", { ...build, buildId: `build.${index}` }, "arrived")).toBe(index);
    });
  });

  it("an ended build's values are gone for every domain, and the Flow's own and other builds' stay", async () => {
    await inEach(sqlite, async (fresh) => {
      const store = fresh();
      await store.put("warehouse", build, "arrived", true);
      await store.put("ledger", build, "totals", [1, 2]);
      await store.put("warehouse", { ...build, buildId: "build.2" }, "arrived", "other");
      await store.put("warehouse", flow, "cleared", ["ref.1"]);
      await store.endBuild(build);
      const after = fresh();
      expect(await after.get("warehouse", build, "arrived")).toBeUndefined();
      expect(await after.get("ledger", build, "totals")).toBeUndefined();
      expect(await after.get("warehouse", { ...build, buildId: "build.2" }, "arrived")).toBe("other");
      expect(await after.get("warehouse", flow, "cleared")).toEqual(["ref.1"]);
      // Ending a build that kept nothing, or one ended already, is no fault.
      await store.endBuild(build);
      await store.endBuild({ ...build, buildId: "build.never" });
    });
  });
});

describe.each([false, true])("the Flow's next build (SQLite=%s)", (sqlite) => {
  it("retires every build a stopped host left, and keeps every build this host is running", async () => {
    await withRoot(sqlite, async (root) => {
      // A host that stopped mid-build left build.old behind.
      await storeAt(root).put("warehouse", { ...build, buildId: "build.old" }, "arrived", true);
      const host = storeAt(root);
      await host.put("warehouse", { ...build, buildId: "run.recovery" }, "arrived", "recovering");
      await host.put("warehouse", { ...build, buildId: "build.other-flow", flowId: "flow.2" }, "arrived", "elsewhere");
      await host.startBuild({ ...build, buildId: "build.next" });
      await host.put("warehouse", { ...build, buildId: "build.next" }, "arrived", "next");
      const read = storeAt(root);
      expect(await read.get("warehouse", { ...build, buildId: "build.old" }, "arrived")).toBeUndefined();
      expect(await read.get("warehouse", { ...build, buildId: "run.recovery" }, "arrived")).toBe("recovering");
      expect(await read.get("warehouse", { ...build, buildId: "build.next" }, "arrived")).toBe("next");
      expect(await read.get("warehouse", { ...build, buildId: "build.other-flow", flowId: "flow.2" }, "arrived")).toBe("elsewhere");
      // Ended, a build is no longer running: the next build retires what it wrote after.
      await host.endBuild({ ...build, buildId: "run.recovery" });
      await host.put("warehouse", { ...build, buildId: "run.recovery" }, "late", true);
      await host.endBuild({ ...build, buildId: "run.recovery" });
      await host.startBuild({ ...build, buildId: "build.after" });
      expect(await read.get("warehouse", { ...build, buildId: "build.next" }, "arrived")).toBe("next");
      expect(await read.get("warehouse", { ...build, buildId: "run.recovery" }, "late")).toBeUndefined();
    });
  });
});

describe("the domain build state", () => {
  it("lives under the Flow's own directory, one record per value and a marker per build", async () => {
    await withRoot(false, async (root) => {
      const store = storeAt(root);
      await store.put("warehouse", flow, "k", 1);
      await store.put("warehouse", build, "a", 1);
      await store.put("warehouse", build, "b", 2);
      const directory = flowDirectory(root);
      expect(JSON.parse(await readFile(path.join(directory, "flow", "warehouse", "k.json"), "utf8")).data).toEqual({ schemaVersion: 2, kind: "value", domainId: "warehouse", buildId: null, key: "k", value: 1 });
      const values = path.join(directory, "builds", "build_01", "values", "warehouse");
      expect((await readdir(values)).sort()).toEqual(["a.json", "b.json"]);
      expect(JSON.parse(await readFile(path.join(directory, "builds", "build_01", "build.json"), "utf8")).data).toMatchObject({ kind: "build", buildId: "build.1" });
    });
  });

  it("keeps apart domains, builds and keys whose names differ only by case or by `.`, `:` and `_`, on disk and in memory alike", async () => {
    const store = storeAt(undefined);
    await store.put("warehouse", flow, "k", 1);
    await store.put("Warehouse", flow, "k", 2);
    await store.put("warehouse", build, "a:b", 3);
    await store.put("warehouse", build, "a_b", 4);
    await store.put("warehouse", build, "A_B", 5);
    await store.put("warehouse", { ...build, buildId: "Build.1" }, "a:b", 6);
    expect([await store.get("warehouse", flow, "k"), await store.get("Warehouse", flow, "k")]).toEqual([1, 2]);
    expect([await store.get("warehouse", build, "a:b"), await store.get("warehouse", build, "a_b"), await store.get("warehouse", build, "A_B")]).toEqual([3, 4, 5]);
    expect(await store.get("warehouse", { ...build, buildId: "Build.1" }, "a:b")).toBe(6);
    await withRoot(false, async (root) => {
      await storeAt(root).put("warehouse", flow, "k", 1);
      await storeAt(root).put("Warehouse", flow, "k", 2);
      await storeAt(root).put("warehouse", flow, "K", 3);
      expect([await storeAt(root).get("warehouse", flow, "k"), await storeAt(root).get("Warehouse", flow, "k"), await storeAt(root).get("warehouse", flow, "K")]).toEqual([1, 2, 3]);
    });
  });

  it("refuses a record that is not the one asked for, never reading it as another's value or as none", async () => {
    await withRoot(false, async (root) => {
      const { ProgramJsonStore } = await import("../../../../framework/persistence/program-state/storage.ts");
      const file = path.join(flowDirectory(root), "flow", "warehouse", "k.json");
      await new ProgramJsonStore(file, () => ({})).write({ schemaVersion: 2, kind: "value", domainId: "warehouse", buildId: null, key: "other", value: 1 });
      await expect(storeAt(root).get("warehouse", flow, "k")).rejects.toThrow(refusedWith("domain_build_state.document_invalid"));
      await expect(storeAt(root).drop("warehouse", flow, "k")).rejects.toThrow(refusedWith("domain_build_state.document_invalid"));
      await new ProgramJsonStore(file, () => ({})).write({ schemaVersion: 1, values: {} });
      await expect(storeAt(root).get("warehouse", flow, "k")).rejects.toThrow(refusedWith("domain_build_state.document_invalid"));
    });
  });

  it("lets a storage failure reach the caller as the error it is", async () => {
    await withRoot(false, async (root) => {
      // A file where the Flow's directory of records should be: nothing can be written under it.
      await writeFile(path.join(root, "blocker"), "");
      const projects = new AutomationStudioProjectPaths(path.join(root, "blocker"));
      const store = new AutomationStudioDomainBuildStateStore(() => projects);
      const failed = await store.put("warehouse", build, "k", 1).then(() => undefined, (error: unknown) => error);
      expect(failed).toBeInstanceOf(Error);
      expect((failed as Error).name).not.toBe("AutomationStudioDomainBuildStateRefusal");
    });
  });

  it("keeps a service with no root in memory, and a refused write leaves what was there", async () => {
    const store = storeAt(undefined);
    await store.put("warehouse", build, "k", { a: 1 });
    await expect(store.put("warehouse", build, "k", Number.NaN)).rejects.toThrow(refusedWith("domain_build_state.value_invalid"));
    expect(await store.get("warehouse", build, "k")).toEqual({ a: 1 });
    expect(await storeAt(undefined).get("warehouse", build, "k")).toBeUndefined();
  });

  it("refuses an id or a key outside its format, never naming the value", async () => {
    const store = storeAt(undefined);
    await expect(store.put("warehouse", { ...build, projectId: "../up" }, "k", 1)).rejects.toThrow(refusedWith("domain_build_state.scope_invalid"));
    await expect(store.put("warehouse", { ...build, buildId: "" }, "k", 1)).rejects.toThrow(refusedWith("domain_build_state.scope_invalid"));
    await expect(store.put("ware house", build, "k", 1)).rejects.toThrow(refusedWith("domain_build_state.scope_invalid"));
    await expect(store.put("warehouse", build, "has space", 1)).rejects.toThrow(refusedWith("domain_build_state.key_invalid"));
    await expect(store.endBuild({ ...build, buildId: "../up" })).rejects.toThrow(refusedWith("domain_build_state.scope_invalid"));
    await expect(store.startBuild({ ...build, flowId: "" })).rejects.toThrow(refusedWith("domain_build_state.scope_invalid"));
    const cyclic: Record<string, unknown> = { secret: "sss" };
    cyclic.self = cyclic;
    const refused = await store.put("warehouse", build, "k", cyclic as unknown as JsonValue).then(() => undefined, (error: unknown) => error);
    expect(refused).toEqual(refusedWith("domain_build_state.value_invalid"));
    expect(String((refused as Error).message)).not.toContain("sss");
  });
});
