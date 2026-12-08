"use client";

import { useState, type FormEvent } from "react";
import { useProgramTransport } from "../../automation-studio/data/use-program-transport";
import { createAutomationProject, useProjectList } from "../../automation-studio/project";
import { Button, EmptyState, ErrorState, Field, InlineNotice, LinkButton, SkeletonRows } from "../../panel-kit";
import { notifyProjectsChanged, usePanelContext } from "../../panel-shell";

/** What Flows shows before a project is chosen: pick one, or make one, without going to the top bar. */
export function FlowsProjectPicker() {
  const studio = useProgramTransport("automation-studio");
  const { dispatch } = usePanelContext();
  const list = useProjectList();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const choose = (projectId: string) => dispatch({ type: "project", projectId });
  const create = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setFailure("");
    try {
      const result = await createAutomationProject(studio, { name: trimmed, description: "", categoryId: null, authorizationPin: "" });
      const project = result.ok ? result.payload?.project : undefined;
      if (!project) return setFailure(result.error ?? "The project could not be created.");
      notifyProjectsChanged();
      choose(project.id);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flows-picker" aria-label="Choose a project">
      {list.state === "loading" ? <SkeletonRows label="Loading the projects" /> : null}
      {list.state === "error" ? <ErrorState title="The projects could not be loaded" message={list.message} onRetry={list.reload} /> : null}
      {list.state === "ready" && list.projects.length === 0 ? <EmptyState title="There are no projects yet" description="Create the first one below." /> : null}
      {list.state === "ready" && list.projects.length > 0 ? (
        <ul className="flows-rows">
          {list.projects.map((project) => (
            <li key={project.id} className="flows-row">
              <span className="flows-row-name">{project.name}</span>
              <Button onClick={() => choose(project.id)} aria-label={`Open ${project.name}`}>Open</Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="flows-new" onSubmit={(event) => void create(event)}>
        <div className="flows-new-field">
          <Field label="New project">
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name the project" />
          </Field>
        </div>
        <div className="flows-new-actions">
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Create project</Button>
          <LinkButton href="/projects">All projects</LinkButton>
        </div>
        {failure ? <InlineNotice tone="error" message={failure} /> : null}
      </form>
    </section>
  );
}
