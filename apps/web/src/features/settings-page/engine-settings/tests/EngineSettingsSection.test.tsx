// The Engine settings section (settings plan, E7): groups behaviour, access, and read-only server
// settings, shows file values with their source (`from`) and restart note, lets authorized users
// set and clear workspace and project overrides, and displays refusals in plain words.

import React from "react";
import { act, create } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { EngineSettingsSection } from "../EngineSettingsSection";
import { createPanelEngineSettingsApi } from "../engine-settings-api";
import type { EngineSettingItem, EngineSettingsApi, EngineSettingsRead, EngineSettingsScope } from "../types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = async () => { await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); }); };
const textOf = (node: any): string => typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : node?.children ? textOf(node.children) : "";

const ALL_LAYERS = ["default", "server", "workspace", "project", "client", "fluxnode", "run"] as const;
const ACCESS_LAYERS = ["default", "server", "workspace", "project"] as const;

function sampleItems(options: { canReadAccess?: boolean; budgetWorkspace?: number; projectRecordings?: boolean } = {}): EngineSettingItem[] {
  const canReadAccess = options.canReadAccess ?? true;
  const behaviour: EngineSettingItem[] = [
    {
      key: "recordings",
      kind: "behaviour",
      description: "Save recordings of exploring and repairing attempts.",
      value: options.projectRecordings ?? true,
      setBy: options.projectRecordings === undefined ? "default" : "project",
      defaultValue: true,
      merge: "replace",
      layers: ALL_LAYERS,
      ...(options.projectRecordings === undefined ? {} : { projectValue: options.projectRecordings })
    },
    {
      key: "budgetUsd",
      kind: "behaviour",
      description: "Maximum spending per run, in dollars.",
      value: options.budgetWorkspace ?? 2,
      setBy: options.budgetWorkspace === undefined ? "server" : "workspace",
      ...(options.budgetWorkspace === undefined ? { from: "fluxiq.settings.json" } : {}),
      defaultValue: 0.25,
      merge: "replace",
      layers: ALL_LAYERS,
      serverValue: 2,
      serverFrom: "fluxiq.settings.json",
      ...(options.budgetWorkspace === undefined ? {} : { workspaceValue: options.budgetWorkspace })
    }
  ];
  if (!canReadAccess) return behaviour;
  return [
    ...behaviour,
    {
      key: "permissions.askAtStart",
      kind: "access",
      description: "Whether every run asks its permission question at start.",
      value: "always",
      setBy: "server",
      from: "fluxiq.settings.json",
      defaultValue: "when-asked",
      merge: "replace",
      layers: ACCESS_LAYERS,
      serverValue: "always",
      serverFrom: "fluxiq.settings.json"
    },
    {
      key: "server.signup",
      kind: "access",
      description: "Whether new accounts may sign up.",
      value: "off",
      setBy: "server",
      from: "fluxiq.settings.json",
      defaultValue: "open",
      merge: "replace",
      layers: ["default", "server"],
      serverValue: "off",
      serverFrom: "fluxiq.settings.json"
    },
    {
      key: "models.keyChoice",
      kind: "access",
      description: "Which model key serves the workspace.",
      value: undefined,
      setBy: "default",
      merge: "replace",
      layers: ["default", "workspace"],
      record: "secret-keys"
    },
    {
      key: "server.publicOrigin",
      kind: "server",
      description: "Public origin of this FluxIQ instance.",
      value: "https://fluxiq.example.org",
      setBy: "server",
      from: "fluxiq.settings.json",
      merge: "replace",
      layers: ["default", "server"],
      serverValue: "https://fluxiq.example.org",
      serverFrom: "fluxiq.settings.json"
    }
  ];
}

function fakeApi(options: { canReadAccess?: boolean; budgetWorkspace?: number; projectRecordings?: boolean; refuse?: boolean } = {}) {
  const writes: Array<{ scope: EngineSettingsScope; values: Readonly<Record<string, unknown>> }> = [];
  let current: EngineSettingsRead = {
    serverFile: "fluxiq.settings.json",
    canReadAccess: options.canReadAccess ?? true,
    items: sampleItems(options),
    workspace: options.budgetWorkspace === undefined ? {} : { budgetUsd: options.budgetWorkspace },
    project: options.projectRecordings === undefined ? {} : { recordings: options.projectRecordings }
  };
  const api: EngineSettingsApi = {
    async read() {
      return { ok: true, settings: current };
    },
    async write(scope, values) {
      writes.push({ scope, values });
      if (options.refuse) return { ok: false, error: "Not authorized: iam:SetWorkspaceAccessSettings" };
      // Apply the change to the fake snapshot so re-render reflects the update.
      current = {
        ...current,
        items: current.items.map((item) => {
          if (!Object.prototype.hasOwnProperty.call(values, item.key)) return item;
          const nextValue = values[item.key];
          if (scope.scope === "workspace") {
            if (nextValue === null) {
              const { workspaceValue: _dropped, ...rest } = item;
              return {
                ...rest,
                value: item.serverValue ?? item.defaultValue,
                setBy: item.serverValue !== undefined ? "server" : "default",
                ...(item.serverValue !== undefined && item.serverFrom !== undefined ? { from: item.serverFrom } : {})
              };
            }
            return { ...item, value: nextValue, setBy: "workspace", workspaceValue: nextValue };
          }
          if (nextValue === null) {
            const { projectValue: _dropped, ...rest } = item;
            return { ...rest, value: item.workspaceValue ?? item.serverValue ?? item.defaultValue, setBy: item.workspaceValue !== undefined ? "workspace" : item.serverValue !== undefined ? "server" : "default" };
          }
          return { ...item, value: nextValue, setBy: "project", projectValue: nextValue };
        })
      };
      return { ok: true, settings: current };
    }
  };
  return { api, writes };
}

async function mount(api: EngineSettingsApi, projectId?: string) {
  let renderer: any;
  await act(async () => {
    renderer = create(<EngineSettingsSection api={api} {...(projectId ? { projectId, projectName: "Shop" } : {})} />);
  });
  await settle();
  return renderer;
}

describe("the Engine settings section", () => {
  it("groups behaviour, access, and read-only server settings and displays file source + restart note", async () => {
    const renderer = await mount(fakeApi({ budgetWorkspace: 5 }).api);
    const fullText = textOf(renderer.toJSON());

    expect(fullText).toContain("Engine settings");
    expect(fullText).toContain("Behaviour");
    expect(fullText).toContain("Access");
    expect(fullText).toContain("Server (read-only)");
    expect(fullText).toContain("fluxiq.settings.json");
    expect(fullText).toContain("Restart the server to apply file changes.");
    expect(fullText).toContain("The server's file (fluxiq.settings.json) says 2; this workspace uses 5.");
    expect(fullText).toContain("Managed in secret-keys");

    // Server-only access setting (`server.signup`) and server-kind setting (`server.publicOrigin`) have no input/select controls.
    const signupRow = renderer.root.find((node: any) => node.type === "li" && node.props["data-setting-key"] === "server.signup");
    expect(signupRow.findAllByType("input")).toHaveLength(0);
    expect(signupRow.findAllByType("select")).toHaveLength(0);
    expect(textOf(signupRow)).toContain("Read-only: set in the server's settings file.");
  });

  it("hides access settings cleanly when the caller cannot read access settings", async () => {
    const renderer = await mount(fakeApi({ canReadAccess: false }).api);
    const fullText = textOf(renderer.toJSON());
    expect(fullText).toContain("Behaviour");
    expect(fullText).toContain("Access settings require administrator permission.");
    expect(fullText).not.toContain("permissions.askAtStart");
    expect(fullText).not.toContain("Server (read-only)");
  });

  it("edits workspace behaviour & access values and clears workspace overrides", async () => {
    const { api, writes } = fakeApi({ budgetWorkspace: 5 });
    const renderer = await mount(api);

    // Edit budgetUsd number input and press Save.
    const budgetRow = renderer.root.find((node: any) => node.type === "li" && node.props["data-setting-key"] === "budgetUsd");
    const budgetInput = budgetRow.findByType("input");
    await act(async () => { budgetInput.props.onChange({ target: { value: "3.5" } }); });
    const saveButton = budgetRow.findAllByType("button").find((button: any) => textOf(button) === "Save");
    await act(async () => { saveButton.props.onClick(); });
    await settle();

    // Clear the workspace override on budgetUsd.
    const clearButton = budgetRow.findAllByType("button").find((button: any) => textOf(button) === "Clear override");
    await act(async () => { clearButton.props.onClick(); });
    await settle();

    // Edit access setting permissions.askAtStart via select.
    const accessRow = renderer.root.find((node: any) => node.type === "li" && node.props["data-setting-key"] === "permissions.askAtStart");
    const accessSelect = accessRow.findByType("select");
    await act(async () => { accessSelect.props.onChange({ target: { value: "when-asked" } }); });
    await settle();

    expect(writes).toEqual([
      { scope: { scope: "workspace" }, values: { budgetUsd: 3.5 } },
      { scope: { scope: "workspace" }, values: { budgetUsd: null } },
      { scope: { scope: "workspace" }, values: { "permissions.askAtStart": "when-asked" } }
    ]);
  });

  it("switches to project scope to edit and clear project overrides", async () => {
    const { api, writes } = fakeApi({ projectRecordings: false });
    const renderer = await mount(api, "p1");

    const projectTab = renderer.root.findAllByType("button").find((button: any) => textOf(button) === "Project: Shop");
    await act(async () => { projectTab.props.onClick(); });
    await settle();

    const recordingsRow = renderer.root.find((node: any) => node.type === "li" && node.props["data-setting-key"] === "recordings");
    const checkbox = recordingsRow.findByType("input");
    expect(checkbox.props.checked).toBe(false);
    await act(async () => { checkbox.props.onChange({ target: { checked: true } }); });
    await settle();

    const clearProjectButton = recordingsRow.findAllByType("button").find((button: any) => textOf(button) === "Clear project override");
    await act(async () => { clearProjectButton.props.onClick(); });
    await settle();

    expect(writes).toEqual([
      { scope: { scope: "project", projectId: "p1" }, values: { recordings: true } },
      { scope: { scope: "project", projectId: "p1" }, values: { recordings: null } }
    ]);
  });

  it("shows a write refusal in words and leaves the value unchanged", async () => {
    const renderer = await mount(fakeApi({ refuse: true }).api);
    const accessRow = renderer.root.find((node: any) => node.type === "li" && node.props["data-setting-key"] === "permissions.askAtStart");
    await act(async () => { accessRow.findByType("select").props.onChange({ target: { value: "when-asked" } }); });
    await settle();

    expect(textOf(renderer.toJSON())).toContain("Not authorized: iam:SetWorkspaceAccessSettings");
    expect(accessRow.findByType("select").props.value).toBe("always");
  });
});

describe("the panel's engine settings api", () => {
  it("reads GET /api/panel/settings and writes PUT /api/panel/settings", async () => {
    const calls: Array<{ url: string; init?: RequestInit | undefined }> = [];
    const payload = { canReadAccess: true, items: [], workspace: { retries: 5 }, project: { recordings: false } };
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as unknown as typeof fetch;

    const api = createPanelEngineSettingsApi(fetchImpl);
    expect(await api.read("p 1")).toEqual({ ok: true, settings: payload });
    await api.write({ scope: "project", projectId: "p 1" }, { recordings: null });

    expect(calls[0]!.url).toBe("/api/panel/settings?projectId=p%201");
    expect(calls[1]!.url).toBe("/api/panel/settings");
    expect(calls[1]!.init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ scope: "project", projectId: "p 1", values: { recordings: null } });
  });

  it("returns a plain error when the route is unavailable", async () => {
    const api = createPanelEngineSettingsApi((async () => { throw new Error("down"); }) as unknown as typeof fetch);
    expect(await api.read()).toEqual({ ok: false, error: "Engine settings are not available right now." });
  });
});
