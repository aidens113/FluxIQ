// The offline settings section: both on by default, a workspace toggle and a project toggle read and write
// the panel's route, and a refusal is said in words.

import React from "react";
import { act, create } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { OfflineSettingsSection } from "../OfflineSettingsSection";
import { createPanelOfflineSettingsApi, type OfflineSettingsApi } from "../offline-settings-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = async () => { await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); }); };
const textOf = (node: any): string => typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : node?.children ? textOf(node.children) : "";

function fakeApi(project = true, refuse = false) {
  const writes: unknown[] = [];
  const api: OfflineSettingsApi = {
    async read() {
      return { ok: true, settings: { workspace: { recordings: null, offlineEngine: null }, ...(project ? { project: { recordings: null, offlineEngine: false } } : {}) } };
    },
    async write(scope, change) {
      writes.push({ scope, change });
      return refuse ? { ok: false, error: "You may not change this." } : { ok: true };
    }
  };
  return { api, writes };
}

async function mount(api: OfflineSettingsApi, projectId?: string) {
  let renderer: any;
  await act(async () => { renderer = create(<OfflineSettingsSection api={api} {...(projectId ? { projectId, projectName: "Shop" } : {})} />); });
  await settle();
  return renderer;
}

describe("the offline settings section", () => {
  it("says both are on by default and shows an unset workspace value as on", async () => {
    const renderer = await mount(fakeApi().api);
    expect(textOf(renderer.toJSON())).toContain("Both are on by default");
    const boxes = renderer.root.findAllByType("input");
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box: any) => box.props.checked)).toEqual([true, true]);
  });

  it("writes a workspace toggle through the panel route", async () => {
    const { api, writes } = fakeApi();
    const renderer = await mount(api);
    await act(async () => { renderer.root.findAllByType("input")[1].props.onChange({ target: { checked: false } }); });
    await settle();
    expect(writes).toEqual([{ scope: { scope: "workspace" }, change: { offlineEngine: false } }]);
    expect(renderer.root.findAllByType("input")[1].props.checked).toBe(false);
  });

  it("shows a project's own value, writes it, and can return it to following the workspace", async () => {
    const { api, writes } = fakeApi();
    const renderer = await mount(api, "p1");
    const boxes = renderer.root.findAllByType("input");
    expect(boxes.map((box: any) => box.props.checked)).toEqual([true, true, true, false]);
    await act(async () => { boxes[2].props.onChange({ target: { checked: false } }); });
    await settle();
    await act(async () => { renderer.root.findAllByType("button")[0].props.onClick(); });
    await settle();
    expect(writes).toEqual([
      { scope: { scope: "project", projectId: "p1" }, change: { recordings: false } },
      { scope: { scope: "project", projectId: "p1" }, change: { recordings: null } }
    ]);
  });

  it("says a refusal in words and leaves the value as it was", async () => {
    const renderer = await mount(fakeApi(false, true).api);
    await act(async () => { renderer.root.findAllByType("input")[0].props.onChange({ target: { checked: false } }); });
    await settle();
    expect(textOf(renderer.toJSON())).toContain("You may not change this.");
    expect(renderer.root.findAllByType("input")[0].props.checked).toBe(true);
  });
});

describe("the panel's offline settings api", () => {
  it("reads and writes /api/panel/offline-settings", async () => {
    const calls: Array<{ url: string; init?: RequestInit | undefined }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ workspace: { recordings: false, offlineEngine: null }, project: { recordings: null, offlineEngine: true } }), { status: 200 });
    }) as unknown as typeof fetch;
    const api = createPanelOfflineSettingsApi(fetchImpl);
    expect(await api.read("p 1")).toEqual({ ok: true, settings: { workspace: { recordings: false, offlineEngine: null }, project: { recordings: null, offlineEngine: true } } });
    await api.write({ scope: "project", projectId: "p 1" }, { recordings: true });
    expect(calls[0]!.url).toBe("/api/panel/offline-settings?projectId=p%201");
    expect(calls[1]!.url).toBe("/api/panel/offline-settings");
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ scope: "project", projectId: "p 1", recordings: true });
  });

  it("answers a plain sentence when the route is down", async () => {
    const api = createPanelOfflineSettingsApi((async () => { throw new Error("offline"); }) as unknown as typeof fetch);
    expect(await api.read()).toEqual({ ok: false, error: "The offline settings are not available right now." });
  });
});
