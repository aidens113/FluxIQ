"use client";

import { useEffect, useMemo, useState } from "react";
import { createPanelOfflineSettingsApi, type OfflineSettingPair, type OfflineSettingsApi, type OfflineSettingsScope, type OfflineSettingValue } from "./offline-settings-api";

type Setting = keyof OfflineSettingPair;
type Loaded = { workspace: OfflineSettingPair; project?: OfflineSettingPair };
type State = { status: "loading" } | { status: "unavailable"; error: string } | { status: "ready"; values: Loaded };

const SETTINGS = ["recordings", "offlineEngine"] as const;

const WORDS: Record<Setting, { title: string; what: string }> = {
  recordings: {
    title: "Save recordings.",
    what: "Keeps a recording of each exploring or repairing run with its Flow, so the Flow can be tested again without touching the site."
  },
  offlineEngine: {
    title: "Run Flows offline.",
    what: "Tests a Flow against its saved recordings and fixes what fails, with no live site and no model calls for the replay."
  }
};

/**
 * The two offline settings for the workspace and, when a project is open, for that project. Both are on by default;
 * an unset project value follows the workspace. A person turns either off here (the panel owns configuration).
 */
export function OfflineSettingsSection(props: { projectId?: string | undefined; projectName?: string | undefined; api?: OfflineSettingsApi | undefined }) {
  const fallback = useMemo(() => createPanelOfflineSettingsApi(), []);
  const api = props.api ?? fallback;
  const [state, setState] = useState<State>({ status: "loading" });
  const [problem, setProblem] = useState("");
  const { projectId } = props;

  useEffect(() => {
    let live = true;
    void api.read(projectId).then((read) => {
      if (live) setState(read.ok ? { status: "ready", values: read.settings } : { status: "unavailable", error: read.error });
    });
    return () => {
      live = false;
    };
  }, [api, projectId]);

  async function change(scope: OfflineSettingsScope, setting: Setting, value: OfflineSettingValue) {
    setProblem("");
    const wrote = await api.write(scope, { [setting]: value });
    if (!wrote.ok) {
      setProblem(wrote.error);
      return;
    }
    setState((now) => {
      if (now.status !== "ready") return now;
      const key = scope.scope === "workspace" ? "workspace" : "project";
      const before = now.values[key] ?? { recordings: null, offlineEngine: null };
      return { status: "ready", values: { ...now.values, [key]: { ...before, [setting]: value } } };
    });
  }

  return (
    <section aria-labelledby="settings-offline">
      <h2 id="settings-offline">Recordings and offline testing</h2>
      <p>Both are on by default. Turn one off here for everything in this workspace, or for one project.</p>
      {state.status === "loading" ? <p role="status">Loading these settings…</p> : null}
      {state.status === "unavailable" ? <p role="status">{state.error}</p> : null}
      {problem ? <p role="alert">{problem}</p> : null}
      {state.status === "ready" ? (
        <>
          <h3>This workspace</h3>
          {SETTINGS.map((setting) => (
            <label key={setting} className="settings-offline-row">
              <input type="checkbox" checked={state.values.workspace[setting] !== false} onChange={(event) => void change({ scope: "workspace" }, setting, event.target.checked)} />
              <span><strong>{WORDS[setting].title}</strong> {WORDS[setting].what}</span>
            </label>
          ))}
          {projectId !== undefined && state.values.project ? <ProjectRows projectId={projectId} projectName={props.projectName} workspace={state.values.workspace} project={state.values.project} change={change} /> : null}
        </>
      ) : null}
    </section>
  );
}

function ProjectRows(props: {
  projectId: string;
  projectName: string | undefined;
  workspace: OfflineSettingPair;
  project: OfflineSettingPair;
  change(scope: OfflineSettingsScope, setting: Setting, value: OfflineSettingValue): Promise<void>;
}) {
  const scope: OfflineSettingsScope = { scope: "project", projectId: props.projectId };
  return (
    <>
      <h3>{props.projectName ? `Project: ${props.projectName}` : "This project"}</h3>
      {SETTINGS.map((setting) => {
        const own = props.project[setting];
        const effective = own ?? props.workspace[setting] !== false;
        return (
          <div key={setting} className="settings-offline-row">
            <label>
              <input type="checkbox" checked={effective} onChange={(event) => void props.change(scope, setting, event.target.checked)} />
              <span><strong>{WORDS[setting].title}</strong> {own === null ? "Follows the workspace." : ""}</span>
            </label>
            {own === null ? null : <button type="button" onClick={() => void props.change(scope, setting, null)}>Follow the workspace</button>}
          </div>
        );
      })}
    </>
  );
}
