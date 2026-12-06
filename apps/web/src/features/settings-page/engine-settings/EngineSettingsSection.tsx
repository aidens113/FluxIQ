"use client";

import { useEffect, useMemo, useState } from "react";
import { createPanelEngineSettingsApi } from "./engine-settings-api";
import { SettingRow } from "./SettingRow";
import type { EngineSettingsApi, EngineSettingsRead, EngineSettingsScope } from "./types";
import "./section.css";

type State =
  | { readonly status: "loading" }
  | { readonly status: "unavailable"; readonly error: string }
  | { readonly status: "ready"; readonly settings: EngineSettingsRead };

/**
 * The panel's unified Engine settings section (settings plan, E7): replaces the old offline
 * section. Groups behaviour, access, and read-only server settings, displays each setting's
 * effective value and source layer (including self-host file `from` and restart note), and lets
 * authorized users set or clear workspace and project overrides.
 */
export function EngineSettingsSection(props: {
  projectId?: string | undefined;
  projectName?: string | undefined;
  api?: EngineSettingsApi | undefined;
}) {
  const fallback = useMemo(() => createPanelEngineSettingsApi(), []);
  const api = props.api ?? fallback;
  const { projectId } = props;
  const [state, setState] = useState<State>({ status: "loading" });
  const [activeLayer, setActiveLayer] = useState<"workspace" | "project">("workspace");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (projectId === undefined) setActiveLayer("workspace");
  }, [projectId]);

  useEffect(() => {
    let live = true;
    void api.read(projectId).then((read) => {
      if (!live) return;
      setState(read.ok ? { status: "ready", settings: read.settings } : { status: "unavailable", error: read.error });
    });
    return () => {
      live = false;
    };
  }, [api, projectId]);

  async function save(key: string, value: unknown) {
    setProblem("");
    const scope: EngineSettingsScope = activeLayer === "project" && projectId !== undefined
      ? { scope: "project", projectId }
      : { scope: "workspace" };
    const wrote = await api.write(scope, { [key]: value });
    if (!wrote.ok) {
      setProblem(wrote.error);
      return;
    }
    setState({ status: "ready", settings: wrote.settings });
  }

  const effectiveLayer: "workspace" | "project" = activeLayer === "project" && projectId !== undefined ? "project" : "workspace";
  const behaviourItems = state.status === "ready" ? state.settings.items.filter((item) => item.kind === "behaviour") : [];
  const accessItems = state.status === "ready" ? state.settings.items.filter((item) => item.kind === "access") : [];
  const serverItems = state.status === "ready" ? state.settings.items.filter((item) => item.kind === "server") : [];

  return (
    <section aria-labelledby="settings-engine" className="engine-settings">
      <h2 id="settings-engine">Engine settings</h2>
      <p>Effective values resolve from Core&apos;s defaults, the server&apos;s settings file, this workspace, and this project.</p>
      {state.status === "loading" ? <p role="status">Loading engine settings…</p> : null}
      {state.status === "unavailable" ? <p role="status">{state.error}</p> : null}
      {problem ? <p role="alert" className="settings-problem">{problem}</p> : null}
      {state.status === "ready" ? (
        <>
          {state.settings.serverFile ? (
            <p className="engine-settings-file-banner">
              Server settings file: <code>{state.settings.serverFile}</code>. Restart the server to apply file changes.
            </p>
          ) : null}
          {projectId !== undefined ? (
            <div className="engine-settings-scopes" role="group" aria-label="Settings scope">
              <button
                type="button"
                className="button"
                aria-pressed={effectiveLayer === "workspace"}
                onClick={() => setActiveLayer("workspace")}
              >
                This workspace
              </button>
              <button
                type="button"
                className="button"
                aria-pressed={effectiveLayer === "project"}
                onClick={() => setActiveLayer("project")}
              >
                {props.projectName ? `Project: ${props.projectName}` : "This project"}
              </button>
            </div>
          ) : null}

          <div className="engine-settings-group" data-group="behaviour">
            <h3>Behaviour</h3>
            <ul className="engine-settings-list">
              {behaviourItems.map((item) => (
                <SettingRow key={item.key} item={item} activeLayer={effectiveLayer} onSave={save} onProblem={setProblem} />
              ))}
            </ul>
          </div>

          <div className="engine-settings-group" data-group="access">
            <h3>Access</h3>
            {state.settings.canReadAccess ? (
              <ul className="engine-settings-list">
                {accessItems.map((item) => (
                  <SettingRow key={item.key} item={item} activeLayer={effectiveLayer} onSave={save} onProblem={setProblem} />
                ))}
              </ul>
            ) : (
              <p className="settings-muted">Access settings require administrator permission.</p>
            )}
          </div>

          {serverItems.length > 0 ? (
            <details className="engine-settings-group" data-group="server">
              <summary><h3>Server (read-only)</h3></summary>
              <p className="settings-muted">Read once when the server starts. Edit the server&apos;s settings file and restart the server to apply file changes.</p>
              <ul className="engine-settings-list">
                {serverItems.map((item) => (
                  <SettingRow key={item.key} item={item} activeLayer={effectiveLayer} onSave={save} onProblem={setProblem} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
