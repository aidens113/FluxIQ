// The run-level resolver (settings plan, E2): a value set at each of the seven layers comes back
// with that layer; `lowest`, `entries` and `fallback` keys resolve as the registry declares; the
// panel's person, Flow and task values read inside their layers; the caller's frame is scoped.
import { describe, expect, it } from "vitest";
import { SettingsBinding, SettingsCallerFrame, SettingsPanelStore, resolveSettingsForRun } from "../index.ts";

function bound(server?: Record<string, unknown>): { owner: object; panel: SettingsPanelStore } {
  const owner = {};
  const panel = new SettingsPanelStore();
  SettingsBinding.bind(owner, { ...(server === undefined ? {} : { server: { values: server, from: "fluxiq.settings.json" } }), panel });
  return { owner, panel };
}

describe("resolveSettingsForRun", () => {
  it("gives Core's default, set by default, when no layer says anything", async () => {
    const { owner } = bound();
    const resolved = await resolveSettingsForRun(owner, { projectId: "project.a" });
    expect(resolved["retries"]).toEqual({ value: 3, setBy: "default" });
    expect(resolved["recordings"]).toEqual({ value: true, setBy: "default" });
  });

  it("returns a value set at each of the seven layers with that layer", async () => {
    const { owner, panel } = bound({ retries: 4 });
    await panel.setWorkspace({ judge: "off" });
    await panel.setProject("project.a", { timeoutMs: 90_000 });
    const resolved = await SettingsCallerFrame.within(
      { client: { values: { budgetUsd: 1 } }, fluxnode: { values: { model: "model.fluxnode" } }, run: { values: { mode: "explore" } } },
      async () => await resolveSettingsForRun(owner, { projectId: "project.a" })
    );
    expect(resolved["retries"]).toMatchObject({ value: 4, setBy: "server", from: "fluxiq.settings.json" });
    expect(resolved["judge"]).toMatchObject({ value: "off", setBy: "workspace" });
    expect(resolved["timeoutMs"]).toMatchObject({ value: 90_000, setBy: "project" });
    expect(resolved["budgetUsd"]).toMatchObject({ value: 1, setBy: "client" });
    expect(resolved["model"]).toMatchObject({ value: "model.fluxnode", setBy: "fluxnode" });
    expect(resolved["mode"]).toMatchObject({ value: "explore", setBy: "run" });
    expect(resolved["pace.minStepGapMs"]?.setBy).toBe("default");
  });

  it("lets a higher layer win for a replace key, and leaves a lower one standing when nothing higher says anything", async () => {
    const { owner, panel } = bound({ retries: 4 });
    await panel.setWorkspace({ retries: 5 });
    await panel.setProject("project.a", { retries: 6 });
    const stacked = await SettingsCallerFrame.within({ run: { values: { retries: 9 } } }, async () => await resolveSettingsForRun(owner, { projectId: "project.a" }));
    expect(stacked["retries"]).toMatchObject({ value: 9, setBy: "run" });
    expect((await resolveSettingsForRun(owner, { projectId: "project.a" }))["retries"]).toMatchObject({ value: 6, setBy: "project" });
    expect((await resolveSettingsForRun(owner, { projectId: "project.b" }))["retries"]).toMatchObject({ value: 5, setBy: "workspace" });
  });

  it("takes the lowest of every layer for a lowest key, a Flow's own value included", async () => {
    const { owner, panel } = bound({ budgetCeilingUsd: 0.25 });
    await panel.setScoped("flow", "flow.1", { budgetCeilingUsd: 0.1 });
    await panel.setWorkspace({ budgetCeilingUsd: 5 });
    const withFlow = await resolveSettingsForRun(owner, { projectId: "project.a", flowId: "flow.1" });
    expect(withFlow["budgetCeilingUsd"]).toMatchObject({ value: 0.1, setBy: "project", from: "flow:flow.1" });
    const without = await resolveSettingsForRun(owner, { projectId: "project.a" });
    expect(without["budgetCeilingUsd"]).toMatchObject({ value: 0.25, setBy: "server" });
    const higher = await SettingsCallerFrame.within({ run: { values: { budgetCeilingUsd: 0.5 } } }, async () => await resolveSettingsForRun(owner, { projectId: "project.a" }));
    expect(higher["budgetCeilingUsd"]).toMatchObject({ value: 0.25, setBy: "server" });
  });

  it("merges an entries key by id, each entry keeping its own layer", async () => {
    const { owner, panel } = bound();
    await panel.setWorkspace({ prompts: { "explorer.role.task": { mode: "append", text: "From the workspace." }, "explorer.role.work_list": { mode: "append", text: "Workspace b." } } });
    const resolved = await SettingsCallerFrame.within({ run: { values: { prompts: { "explorer.role.work_list": { mode: "default" } } } } }, async () => await resolveSettingsForRun(owner, { projectId: "project.a" }));
    expect(resolved["prompts"]?.value).toEqual({ "explorer.role.task": { mode: "append", text: "From the workspace." } });
    expect(resolved["prompts"]?.entries).toEqual({ "explorer.role.task": { setBy: "workspace" } });
  });

  it("stands a fallback key on the key it names only when no layer set it, and a Flow's level beats a starting value", async () => {
    const { owner, panel } = bound({ startingHumanness: 30 });
    const standing = await resolveSettingsForRun(owner, { projectId: "project.a" });
    expect(standing["humanness"]).toMatchObject({ value: 30, setBy: "server", via: "startingHumanness" });
    await panel.setScoped("person", "person.1", { startingHumanness: 45 });
    await panel.setScoped("flow", "flow.1", { humanness: 80 });
    const stored = await resolveSettingsForRun(owner, { projectId: "project.a", flowId: "flow.1", personId: "person.1" });
    expect(stored["humanness"]).toMatchObject({ value: 80, setBy: "project", from: "flow:flow.1" });
    expect(stored["startingHumanness"]).toMatchObject({ value: 45, setBy: "workspace", from: "person:person.1" });
    const personOnly = await resolveSettingsForRun(owner, { projectId: "project.a", personId: "person.1" });
    expect(personOnly["humanness"]).toMatchObject({ value: 45, setBy: "workspace", via: "startingHumanness" });
  });

  it("reads the caller's frame only inside it", async () => {
    const { owner } = bound();
    await SettingsCallerFrame.within({ client: { values: { recordings: false } } }, async () => {
      expect((await resolveSettingsForRun(owner, { projectId: "project.a" }))["recordings"]).toMatchObject({ value: false, setBy: "client" });
    });
    expect((await resolveSettingsForRun(owner, { projectId: "project.a" }))["recordings"]).toMatchObject({ value: true, setBy: "default" });
    expect(SettingsCallerFrame.current()).toEqual({});
  });

  it("keeps each service's binding apart, and gives a service nobody bound an empty server layer", async () => {
    const one = bound({ retries: 7 });
    const two = bound({ retries: 8 });
    expect((await resolveSettingsForRun(one.owner, { projectId: "p" }))["retries"]?.value).toBe(7);
    expect((await resolveSettingsForRun(two.owner, { projectId: "p" }))["retries"]?.value).toBe(8);
    expect((await resolveSettingsForRun({}, { projectId: "p" }))["retries"]).toEqual({ value: 3, setBy: "default" });
  });
});
