// The panel's settings store (settings plan, E2): the workspace's and each project's values kept
// apart, a key set and cleared on its own, values checked as they enter, a repository when there
// is one, and no reader for the old offline-settings records.
import { describe, expect, it } from "vitest";
import type { RecordEnvelope, Repository } from "../../persistence/repository/types.ts";
import { SettingsPanelStore } from "../index.ts";

function memoryRepository(records: Map<string, RecordEnvelope>): Repository {
  return {
    list: async () => [...records.values()],
    get: async (id) => records.get(id) ?? null,
    put: async (record) => {
      records.set(record.id, record);
      return record;
    },
    delete: async (id) => records.delete(id)
  };
}

describe("SettingsPanelStore", () => {
  it("keeps the workspace's and each project's values apart, and clears one key at a time with null", async () => {
    const panel = new SettingsPanelStore();
    expect(await panel.workspace()).toEqual({});
    expect(await panel.setWorkspace({ offlineEngine: false, retries: 5 })).toEqual({ offlineEngine: false, retries: 5 });
    expect(await panel.setProject("project.a", { recordings: false, offlineEngine: true })).toEqual({ recordings: false, offlineEngine: true });
    expect(await panel.project("project.b")).toEqual({});
    expect(await panel.setProject("project.a", { recordings: null })).toEqual({ offlineEngine: true });
    expect(await panel.setWorkspace({ retries: null })).toEqual({ offlineEngine: false });
    expect(await panel.setWorkspace({ judge: undefined })).toEqual({ offlineEngine: false });
    expect(await panel.workspace()).toEqual({ offlineEngine: false });
  });

  it("takes a key in its dotted form, and keeps a person's, a Flow's and a task's values apart", async () => {
    const panel = new SettingsPanelStore();
    await panel.setWorkspace({ "deadlines.llmCallMs": 20_000 });
    await panel.setScoped("person", "person.1", { startingHumanness: 40 });
    await panel.setScoped("flow", "flow.1", { humanness: 60 });
    expect(await panel.workspace()).toEqual({ "deadlines.llmCallMs": 20_000 });
    expect(await panel.scoped("person", "person.1")).toEqual({ startingHumanness: 40 });
    expect(await panel.scoped("flow", "flow.1")).toEqual({ humanness: 60 });
    expect(await panel.scoped("task", "flow.1")).toEqual({});
  });

  it("refuses a value its setting does not take, a key it does not list at that layer or scope, and a key that is not a setting", async () => {
    const panel = new SettingsPanelStore();
    await expect(panel.setWorkspace({ recordings: "off" })).rejects.toThrow(/recordings/u);
    await expect(panel.setWorkspace({ retries: 1 })).rejects.toThrow(/retries is at least 3/u);
    await expect(panel.setWorkspace({ nonsense: true })).rejects.toThrow(/nonsense: is not a setting/u);
    await expect(panel.setWorkspace({ nonsense: null })).rejects.toThrow(/nonsense: is not a setting/u);
    await expect(panel.setScoped("flow", "flow.1", { recordings: true })).rejects.toThrow(/is not kept per flow/u);
    await expect(panel.setProject(" ", { recordings: false })).rejects.toThrow(/project's settings need its id/u);
    // A refused change leaves what was kept as it was.
    await panel.setWorkspace({ recordings: false });
    await expect(panel.setWorkspace({ offlineEngine: false, nonsense: 1 })).rejects.toThrow();
    expect(await panel.workspace()).toEqual({ recordings: false });
  });

  it("reads and writes through a repository when it has one, keeping only registered settings", async () => {
    const records = new Map<string, RecordEnvelope>();
    const repository = memoryRepository(records);
    const panel = new SettingsPanelStore({ repository, now: () => 7 });
    await panel.setProject("project.a", { recordings: false });
    expect(records.get("settings:project:project.a")).toMatchObject({ kind: SettingsPanelStore.kind, data: { recordings: false }, updatedAtMs: 7 });
    expect(SettingsPanelStore.kind).toBe("automation.settings");
    records.set("settings:workspace", { id: "settings:workspace", kind: SettingsPanelStore.kind, scope: {}, data: { offlineEngine: false, stray: 1 }, createdAtMs: 1, updatedAtMs: 1 });
    expect(await new SettingsPanelStore({ repository }).workspace()).toEqual({ offlineEngine: false });
  });

  it("does not read the old offline-settings records", async () => {
    const records = new Map<string, RecordEnvelope>();
    records.set("offline-settings:workspace", { id: "offline-settings:workspace", kind: "automation.offline-settings", scope: {}, data: { recordings: false }, createdAtMs: 1, updatedAtMs: 1 });
    records.set("offline-settings:project:project.a", { id: "offline-settings:project:project.a", kind: "automation.offline-settings", scope: {}, data: { offlineEngine: false }, createdAtMs: 1, updatedAtMs: 1 });
    const panel = new SettingsPanelStore({ repository: memoryRepository(records) });
    expect(await panel.workspace()).toEqual({});
    expect(await panel.project("project.a")).toEqual({});
  });
});
