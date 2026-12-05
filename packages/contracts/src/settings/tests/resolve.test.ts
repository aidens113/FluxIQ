// The one resolver (settings plan, E1): the order of the seven layers and their scopes, `replace`,
// `lowest`, `entries` and `fallback`, and where each value came from.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SETTING_LAYERS, SETTINGS_REGISTRY, resolveSettings, type SettingDefinition, type SettingLayer, type SettingsLayers, type SettingsRegistry } from "../index.ts";

const ABOVE_DEFAULT = SETTING_LAYERS.filter((layer): layer is Exclude<SettingLayer, "default"> => layer !== "default");

function resolve(layers: SettingsLayers, registry: SettingsRegistry = SETTINGS_REGISTRY) {
  return resolveSettings({ registry, layers });
}

describe("resolveSettings", () => {
  it("gives every value setting Core's default when no layer says anything, and leaves pointer entries out", () => {
    const resolved = resolve({});
    expect(resolved["retries"]).toEqual({ value: 3, setBy: "default" });
    expect(resolved["budgetUsd"]).toEqual({ value: 0.25, setBy: "default" });
    expect(resolved["model"]).toEqual({ value: undefined, setBy: "default" });
    expect(resolved["prompts"]).toEqual({ value: {}, setBy: "default" });
    expect(resolved["permissions.askAtStart"]).toEqual({ value: "when-asked", setBy: "default" });
    expect(Object.keys(resolved)).not.toContain("models.keyChoice");
    expect(Object.keys(resolved).length).toBe(SETTINGS_REGISTRY.filter((definition) => definition.record === undefined).length);
  });

  it("hands out a copy of an object default, so changing one result never changes the registry", () => {
    const first = resolve({})["retryWaits.backoffMs"]?.value as number[];
    first.push(9);
    expect(resolve({})["retryWaits.backoffMs"]?.value).toEqual([250, 1_000, 2_000]);
  });

  it("takes the highest layer that sets a `replace` key, lowest first: server, workspace, project, client, fluxnode, run", () => {
    for (let top = 0; top < ABOVE_DEFAULT.length; top += 1) {
      const layers: SettingsLayers = {};
      ABOVE_DEFAULT.slice(0, top + 1).forEach((layer, index) => {
        layers[layer] = { values: { retries: 10 + index }, from: `${layer}-source` };
      });
      expect(resolve(layers)["retries"]).toEqual({ value: 10 + top, setBy: ABOVE_DEFAULT[top], from: `${ABOVE_DEFAULT[top]}-source` });
    }
  });

  it("lets a lower layer stand when every layer above it says nothing, whether it leaves the key out or sets it undefined or null", () => {
    const resolved = resolve({ server: { values: { judge: "always" }, from: "fluxiq.settings.json" }, client: { values: { judge: undefined } }, run: { values: { judge: null } } });
    expect(resolved["judge"]).toEqual({ value: "always", setBy: "server", from: "fluxiq.settings.json" });
  });

  it("reads the workspace's own value, then a person's, and the project's own, then a Flow's, then a task's, for keys that list those scopes", () => {
    const layers: SettingsLayers = {
      workspace: { values: { startingHumanness: 10 }, scoped: { person: { values: { startingHumanness: 20 }, from: "person:p1" } } },
      project: { values: { humanness: 30 }, scoped: { flow: { values: { humanness: 40 }, from: "flow:f1" }, task: { values: { humanness: 50 }, from: "task:t1" } } }
    };
    const resolved = resolve(layers);
    expect(resolved["startingHumanness"]).toEqual({ value: 20, setBy: "workspace", from: "person:p1" });
    expect(resolved["humanness"]).toEqual({ value: 50, setBy: "project", from: "task:t1" });
    const withoutTask = resolve({ project: { values: { humanness: 30 }, scoped: { flow: { values: { humanness: 40 }, from: "flow:f1" } } } });
    expect(withoutTask["humanness"]).toEqual({ value: 40, setBy: "project", from: "flow:f1" });
  });

  it("does not read a scope for a key that does not list it", () => {
    const resolved = resolve({ project: { values: { retries: 6 }, scoped: { flow: { values: { retries: 9 } } } } });
    expect(resolved["retries"]).toEqual({ value: 6, setBy: "project" });
  });

  it("takes the smallest value of a `lowest` key over every layer and scope, naming the layer that held it", () => {
    expect(resolve({})["budgetCeilingUsd"]).toEqual({ value: undefined, setBy: "default" });
    const resolved = resolve({
      server: { values: { budgetCeilingUsd: 0.1 }, from: "fluxiq.settings.json" },
      project: { scoped: { flow: { values: { budgetCeilingUsd: 0.25 }, from: "flow:f1" } } },
      run: { values: { budgetCeilingUsd: 3 } }
    });
    expect(resolved["budgetCeilingUsd"]).toEqual({ value: 0.1, setBy: "server", from: "fluxiq.settings.json" });
    const flowLowest = resolve({ server: { values: { budgetCeilingUsd: 0.5 } }, project: { scoped: { flow: { values: { budgetCeilingUsd: 0.25 }, from: "flow:f1" } } } });
    expect(flowLowest["budgetCeilingUsd"]).toEqual({ value: 0.25, setBy: "project", from: "flow:f1" });
  });

  it("counts a numeric default in `lowest`, and leaves a tie with the lower layer", () => {
    const ceiling: SettingDefinition<number> = { key: "ceiling", schema: z.number(), default: 2, description: "test", kind: "behaviour", layers: SETTING_LAYERS, merge: "lowest", carrier: "none" };
    expect(resolve({ run: { values: { ceiling: 3 } } }, [ceiling])["ceiling"]).toEqual({ value: 2, setBy: "default" });
    expect(resolve({ server: { values: { ceiling: 1 } }, run: { values: { ceiling: 1 } } }, [ceiling])["ceiling"]).toEqual({ value: 1, setBy: "server" });
  });

  it("merges an `entries` key by id: a higher layer's entry replaces a lower one whole, and `default` drops it", () => {
    const resolved = resolve({
      server: { values: { prompts: { "explorer.role.task": { mode: "append", text: "file" }, "explorer.role.rows": { mode: "append", text: "rows" } } }, from: "fluxiq.settings.json" },
      fluxnode: { values: { prompts: { "explorer.role.task": { mode: "replace", text: "node" }, "domain.instructions": { mode: "append", text: "domain" } } } },
      run: { values: { prompts: { "explorer.role.rows": { mode: "default" } } } }
    });
    expect(resolved["prompts"]).toEqual({
      value: { "explorer.role.task": { mode: "replace", text: "node" }, "domain.instructions": { mode: "append", text: "domain" } },
      setBy: "run",
      entries: { "explorer.role.task": { setBy: "fluxnode" }, "domain.instructions": { setBy: "fluxnode" } }
    });
    expect(resolve({ client: { values: { tools: { finish: { mode: "default" } } } } })["tools"]).toEqual({ value: {}, setBy: "client", entries: {} });
  });

  it("replaces `judgeCriteria` as a whole, as today", () => {
    const resolved = resolve({ fluxnode: { values: { judgeCriteria: ["a", "b"] } }, run: { values: { judgeCriteria: ["c"] } } });
    expect(resolved["judgeCriteria"]).toEqual({ value: ["c"], setBy: "run" });
  });

  it("lets the fallback key stand only when no layer set the key, naming it in `via`", () => {
    const starting = resolve({ client: { values: { startingHumanness: 35 } } });
    expect(starting["humanness"]).toEqual({ value: 35, setBy: "client", via: "startingHumanness" });
    const stored = resolve({ client: { values: { startingHumanness: 35 } }, project: { scoped: { flow: { values: { humanness: 0 }, from: "flow:f1" } } } });
    expect(stored["humanness"]).toEqual({ value: 0, setBy: "project", from: "flow:f1" });
    expect(resolve({})["humanness"]).toEqual({ value: undefined, setBy: "default" });
  });

  it("refuses a registry whose fallback is missing or loops, rather than guessing", () => {
    const base = { schema: z.number(), default: undefined, description: "test", kind: "behaviour", layers: SETTING_LAYERS, merge: "replace", carrier: "none" } as const;
    expect(() => resolve({}, [{ ...base, key: "a", fallback: "b" }])).toThrow(/not in the registry/u);
    expect(() => resolve({}, [{ ...base, key: "a", fallback: "b" }, { ...base, key: "b", fallback: "a" }])).toThrow(/falls back to itself/u);
  });
});
