// The two offline settings (t1114, I-7): on by default; each decided by the highest layer that
// says anything about it, and that layer named; the panel's workspace and project values kept and
// cleared; the caller's layers set around one attempt.
import { describe, expect, it } from "vitest";
import type { RecordEnvelope, Repository } from "../../../../persistence/repository/types.ts";
import { AutomationStudioOfflineSettingsBinding, AutomationStudioOfflineSettingsCallerLayers, AutomationStudioOfflineSettingsPanelStore, automationStudioOfflineSettingsFor, resolveAutomationStudioOfflineSettings } from "../index.ts";

describe("resolveAutomationStudioOfflineSettings", () => {
  it("is on, set by the default, when no layer says anything", () => {
    expect(resolveAutomationStudioOfflineSettings({})).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
    expect(resolveAutomationStudioOfflineSettings({ server: {}, workspace: undefined, run: {} })).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
  });

  it("takes each setting from the highest layer that sets it, lowest first: server, workspace, project, client, fluxnode, run", () => {
    const order = ["server", "workspace", "project", "client", "fluxnode", "run"] as const;
    for (const [index, layer] of order.entries()) {
      const below = Object.fromEntries(order.slice(0, index).map((lower) => [lower, { recordings: true, offlineEngine: true }]));
      const above = Object.fromEntries(order.slice(index + 1).map((higher) => [higher, {}]));
      expect(resolveAutomationStudioOfflineSettings({ ...below, [layer]: { recordings: false, offlineEngine: false }, ...above })).toEqual({ recordings: { value: false, setBy: layer }, offlineEngine: { value: false, setBy: layer } });
    }
  });

  it("decides the two settings apart, and a higher layer can turn one back on", () => {
    const resolved = resolveAutomationStudioOfflineSettings({ server: { recordings: false, offlineEngine: false }, project: { recordings: true }, fluxnode: { offlineEngine: false }, run: { recordings: undefined } });
    expect(resolved).toEqual({ recordings: { value: true, setBy: "project" }, offlineEngine: { value: false, setBy: "fluxnode" } });
  });
});

describe("AutomationStudioOfflineSettingsPanelStore", () => {
  it("keeps the workspace's and each project's values apart, and clears one with null", async () => {
    const panel = new AutomationStudioOfflineSettingsPanelStore();
    expect(await panel.workspace()).toEqual({});
    expect(await panel.setWorkspace({ offlineEngine: false })).toEqual({ offlineEngine: false });
    expect(await panel.setProject("project.a", { recordings: false, offlineEngine: true })).toEqual({ recordings: false, offlineEngine: true });
    expect(await panel.project("project.b")).toEqual({});
    expect(await panel.setProject("project.a", { recordings: null })).toEqual({ offlineEngine: true });
    expect(await panel.workspace()).toEqual({ offlineEngine: false });
  });

  it("refuses anything but true, false or null", async () => {
    const panel = new AutomationStudioOfflineSettingsPanelStore();
    await expect(panel.setWorkspace({ recordings: "off" as unknown as boolean })).rejects.toThrow(/on \(true\), off \(false\)/u);
    await expect(panel.setProject(" ", { recordings: false })).rejects.toThrow(/project's offline settings need its id/u);
  });

  it("reads and writes through a repository when it has one, keeping only the two settings", async () => {
    const records = new Map<string, RecordEnvelope>();
    const repository: Repository = {
      list: async () => [...records.values()],
      get: async (id) => records.get(id) ?? null,
      put: async (record) => {
        records.set(record.id, record);
        return record;
      },
      delete: async (id) => records.delete(id)
    };
    const panel = new AutomationStudioOfflineSettingsPanelStore({ repository, now: () => 7 });
    await panel.setProject("project.a", { recordings: false });
    expect(records.get("offline-settings:project:project.a")).toMatchObject({ kind: AutomationStudioOfflineSettingsPanelStore.kind, data: { recordings: false }, updatedAtMs: 7 });
    records.set("offline-settings:workspace", { id: "offline-settings:workspace", kind: AutomationStudioOfflineSettingsPanelStore.kind, scope: {}, data: { offlineEngine: false, stray: 1 }, createdAtMs: 1, updatedAtMs: 1 });
    expect(await new AutomationStudioOfflineSettingsPanelStore({ repository }).workspace()).toEqual({ offlineEngine: false });
  });
});

describe("automationStudioOfflineSettingsFor", () => {
  it("resolves the bound server value, the panel's layers and the caller's frame together", async () => {
    const owner = {};
    const panel = new AutomationStudioOfflineSettingsPanelStore();
    AutomationStudioOfflineSettingsBinding.bind(owner, { server: { recordings: false, offlineEngine: false }, panel });
    expect(await automationStudioOfflineSettingsFor(owner, "project.a")).toEqual({ recordings: { value: false, setBy: "server" }, offlineEngine: { value: false, setBy: "server" } });
    await panel.setWorkspace({ recordings: true });
    await panel.setProject("project.a", { offlineEngine: true });
    expect(await automationStudioOfflineSettingsFor(owner, "project.a")).toEqual({ recordings: { value: true, setBy: "workspace" }, offlineEngine: { value: true, setBy: "project" } });
    expect(await automationStudioOfflineSettingsFor(owner, "project.b")).toEqual({ recordings: { value: true, setBy: "workspace" }, offlineEngine: { value: false, setBy: "server" } });
    const framed = await AutomationStudioOfflineSettingsCallerLayers.within({ client: { recordings: false }, run: { offlineEngine: false } }, () => automationStudioOfflineSettingsFor(owner, "project.a"));
    expect(framed).toEqual({ recordings: { value: false, setBy: "client" }, offlineEngine: { value: false, setBy: "run" } });
    // Outside the frame the caller's layers are gone.
    expect((await automationStudioOfflineSettingsFor(owner, "project.a")).recordings.setBy).toBe("workspace");
  });

  it("is on by default for a service nobody bound", async () => {
    expect(await automationStudioOfflineSettingsFor({}, "project.a")).toEqual({ recordings: { value: true, setBy: "default" }, offlineEngine: { value: true, setBy: "default" } });
  });
});
